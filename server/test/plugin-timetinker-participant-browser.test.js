'use strict';

/*
 * The TimeTinker participant journey in a real browser against a real server: the QR landing page,
 * writing a prediction with consent, the receipt, looking the receipt up before and after the reveal,
 * the closed page linking to voting, the voting page across more than one page of predictions, and an
 * expired link. Regression for R1: the voting page read the old (unpaged) vote-feed shape and showed
 * "No predictions to vote on yet" with predictions available.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Database } = require('../db/sqlite-driver');
const { freePort } = require('./helpers/free-port');
const { SKIP, launch, sleep } = require('./helpers/web-player-e2e');

const ROOT = path.join(__dirname, '..');
const PLUGINS = path.join(ROOT, '..', 'plugins');
const TT = '/api/plugins/timetinker';
const KIOSK = '/api/plugin-kiosk/timetinker';

describe('participant journey in a browser', { skip: SKIP }, () => {
  let dataDir; let proc; let base; let browser; let H; let camp; let codes;
  async function until(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(100); } }
  const api = async (m, p, b) => { const r = await fetch(base + TT + p, { method: m, headers: H, body: b === undefined ? undefined : JSON.stringify(b) }); return r.json(); };

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-part-'));
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    const env = { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'e2e-tt-part',
      PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: PLUGINS, PLUGINS_DIR: path.join(dataDir, 'plugins'), TIMETINKER_TICK_MS: '300' };
    for (const k of ['VIEW_TRUSTED_PROXIES', 'LAN_FENCE', 'LAN_FENCE_SCOPES', 'PLUGIN_DATA_DIR']) delete env[k];
    const start = async () => {
      const fd = fs.openSync(path.join(dataDir, 'boot.log'), 'a');
      proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', fd, fd] });
      for (let i = 0; i < 160; i++) { try { if ((await fetch(base + '/api/status')).ok) return; } catch { /* */ } await sleep(250); }
      throw new Error('no boot');
    };
    await start();
    await new Promise((r) => { proc.once('exit', r); proc.kill('SIGTERM'); });
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    db.prepare("INSERT INTO plugin_state (id, enabled, settings, updated_at) VALUES ('timetinker', 1, ?, strftime('%s','now'))").run(JSON.stringify({ kiosk_networks: 'loopback' }));
    db.close();
    await start();
    const reg = await (await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'p@part.test', password: 'Passw0rd123!x', name: 'P' }) })).json();
    H = { Authorization: `Bearer ${reg.token}`, 'X-Workspace-Id': reg.current_workspace_id, 'Content-Type': 'application/json' };
    camp = await api('POST', '/campaigns', { template: 'cyphercon', base_url: base, settings: { voting_enabled: true, per_participant: 2 } });
    await api('POST', `/campaigns/${camp.id}/transition`, { to: 'collecting' });
    codes = await api('GET', `/campaigns/${camp.id}/codes`);
    browser = await launch();
  });
  after(async () => {
    try { if (browser) await browser.close(); } catch { /* */ }
    if (proc) { proc.kill('SIGTERM'); await sleep(300); }
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  let receipt;
  test('scan, write a prediction, consent, get a receipt', async () => {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(codes.submit_url);
    await page.waitForSelector('#answer');
    await page.click('input[name=q]:nth-of-type(1)');
    await page.type('#answer', 'BROWSER-PREDICTION the badge runs post-quantum TLS');
    await page.type('#name', 'tester_handle');
    await page.click('input[name=vis][value=public_attributed]');
    // Without consent the server refuses, and the page says so.
    await page.click('button[type=submit]');
    assert.ok(await until(() => page.evaluate(() => /agree to public display|keep it private/i.test(document.querySelector('.err').textContent))));
    await page.click('#consent');
    await page.click('button[type=submit]');
    await page.waitForSelector('.receipt');
    receipt = await page.$eval('.receipt', (e) => e.textContent.trim());
    assert.match(receipt, /^TT-[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    await page.close();
  });

  test('the receipt opens nothing before the reveal, and the text after it', async () => {
    const page = await browser.newPage();
    await page.goto(codes.submit_url);
    await page.waitForSelector('#rc');
    await page.type('#rc', receipt.toLowerCase());
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Look up a receipt').click());
    assert.ok(await until(() => page.evaluate(() => /Still sealed/.test(document.body.innerText))));
    assert.ok(!(await page.evaluate(() => document.body.innerText)).includes('BROWSER-PREDICTION'));
    // 60 more predictions from other phones (more than one voting page), approve all, reveal.
    const qs = (await (await fetch(base + KIOSK + '/campaign', { headers: { 'X-TimeTinker-Key': codes.submit_code } })).json()).questions;
    const pq = qs.find((q) => q.kind === 'prediction');
    for (let i = 0; i < 60; i++) {
      await fetch(base + KIOSK + '/submissions', { method: 'POST', headers: { 'X-TimeTinker-Key': codes.submit_code, 'X-TimeTinker-Participant': crypto.randomBytes(24).toString('base64url'), 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_id: pq.id, text: `phone prediction ${i}`, visibility: 'public_anonymous', consent_public: true }) });
    }
    for (;;) {
      const l = await api('GET', `/campaigns/${camp.id}/submissions?visibility=public&moderation=pending&limit=200`);
      if (!l.items.length) break;
      await api('POST', '/moderation', { ids: l.items.map((x) => x.id), action: 'approve' });
    }
    await api('PATCH', `/campaigns/${camp.id}`, { closes_at: new Date(Date.now() + 500).toISOString(), reveal_at: new Date(Date.now() + 1000).toISOString() });
    assert.ok(await until(async () => (await api('GET', `/campaigns/${camp.id}`)).status === 'revealed'));
    await page.reload();
    await page.waitForSelector('#rc');
    await page.type('#rc', receipt);
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Look up a receipt').click());
    assert.ok(await until(() => page.evaluate(() => /BROWSER-PREDICTION/.test(document.body.innerText))));
    assert.match(await page.evaluate(() => document.body.innerText), /on the screens/);
    await page.close();
  });

  test('the closed page links to voting; voting pages through every prediction (R1)', async () => {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(codes.submit_url);
    assert.ok(await until(() => page.evaluate(() => /Submissions are closed/.test(document.body.innerText))));
    const href = await page.$eval('a[href^="vote.html"]', (a) => a.getAttribute('href'));
    assert.match(href, /^vote\.html#c=tts_/);
    await page.goto(new URL(href, codes.submit_url).href);
    await page.waitForSelector('#list .card');
    const first = await page.$$eval('#list .card', (c) => c.length);
    const total = await page.$eval('#count', (e) => parseInt(e.textContent, 10));
    assert.equal(total, 61);
    assert.ok(first < total, 'a first page only');
    while (await page.$eval('button.secondary', (b) => b.style.display !== 'none').catch(() => false)) {
      await page.click('button.secondary');
      await sleep(400);
    }
    assert.equal(await page.$$eval('#list .card', (c) => c.length), 61, 'every prediction reachable');
    // Vote, change the vote: one vote, recorded.
    await page.evaluate(() => [...document.querySelectorAll('#list .card')[0].querySelectorAll('button')].find((b) => b.textContent === 'Correct').click());
    assert.ok(await until(() => page.evaluate(() => /Correct 1/.test(document.querySelectorAll('#list .card')[0].innerText))));
    await page.evaluate(() => [...document.querySelectorAll('#list .card')[0].querySelectorAll('button')].find((b) => b.textContent === 'Incorrect').click());
    assert.ok(await until(() => page.evaluate(() => /Correct 0[\s\S]*Incorrect 1/.test(document.querySelectorAll('#list .card')[0].innerText))));
    await page.close();
  });

  test('an expired (rotated) link explains itself', async () => {
    const old = codes.submit_url;
    await api('POST', `/campaigns/${camp.id}/rotate-codes`);
    const page = await browser.newPage();
    await page.goto(old);
    assert.ok(await until(() => page.evaluate(() => /not valid any more/.test(document.body.innerText))));
    await page.close();
  });
});
