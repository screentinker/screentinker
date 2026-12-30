'use strict';

/*
 * A stream recording downloaded with the mixer's own button in a real browser. The link needs the cookie that came
 * with it (recording-link-access.test.js), and only a browser shows that it keeps that cookie and sends it along
 * with a download. A second browser profile on the same computer, the same network, gets nothing with a copied link.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

const CHROME = [process.env.CHROME, process.env.CHROMIUM_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find((c) => { try { return c && fs.statSync(c).isFile(); } catch { return false; } });
const NAMES = ['First-20261110-101500.mkv', 'Second-20261110-111500.mkv'];

test('the mixer downloads recordings, and a copied link does nothing in another browser', { skip: SKIP, timeout: 120000 }, async (t) => {
  // The mixer lists recordings where the server can stream, which takes a browser and ffmpeg of its own.
  const srv = await startServer('recdl', CHROME ? { CHROME_PATH: CHROME } : {});
  const into = fs.mkdtempSync(path.join(os.tmpdir(), 'st-recdl-in-'));
  let browser;
  try {
    const can = await srv.api('GET', '/stream-out');
    if (!can.available) return t.skip(`no streaming on this computer (${can.reason}), so the mixer lists no recordings`);
    const me = await srv.api('GET', '/auth/me');
    const ws = me.current_workspace_id || (me.user && me.user.current_workspace_id);
    assert.ok(ws, 'the workspace');
    const dir = path.join(srv.dataDir, 'uploads', 'recordings', ws);
    fs.mkdirSync(dir, { recursive: true });
    for (const n of NAMES) fs.writeFileSync(path.join(dir, n), 'the bytes of ' + n);

    browser = await launch();
    const cdp = await browser.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: into });
    const page = await browser.newPage();
    await page.setViewport({ width: 1400, height: 1000 });
    const links = [];
    page.on('response', async (r) => { if (/\/recordings\/[^/]+\/link$/.test(r.url())) links.push((await r.json()).url); });
    await page.goto(srv.base + '/app#/login', { waitUntil: 'domcontentloaded' });
    await page.evaluate((tk) => { localStorage.setItem('token', tk); localStorage.setItem('rd_onboarded', '1'); }, srv.token);
    await page.reload({ waitUntil: 'domcontentloaded' });
    // The mixer opens once the page knows the server is self-hosted; before that its address is the home page.
    await page.waitForFunction(() => document.documentElement.classList.contains('has-broadcast'), { timeout: 30000 });
    await page.evaluate(() => { location.hash = '#/mixer'; });
    await page.waitForSelector(`[data-recget="${NAMES[1]}"]`, { timeout: 30000 });
    // Both at once: one download does not take the other's cookie away.
    await page.evaluate((names) => names.forEach((n) => document.querySelector(`[data-recget="${n}"]`).click()), NAMES);
    for (const n of NAMES) {
      const got = await waitFor(() => { try { return fs.readFileSync(path.join(into, n), 'utf8'); } catch { return null; } }, 20000);
      assert.equal(got, 'the bytes of ' + n);
    }

    assert.equal(links.length, 2);
    const other = await browser.createBrowserContext();
    const theirs = await other.newPage();
    const r = await theirs.goto(srv.base + links[0]);
    assert.equal(r.status(), 403);
    assert.match(await r.text(), /only works in the browser/);
  } finally {
    if (browser) await browser.close().catch(() => {});
    srv.stop();
    fs.rmSync(into, { recursive: true, force: true });
  }
});
