'use strict';
// The dashboard half of the browser check (js/lib/browser-key.js) in a real Chrome: the banner, the email's page, a save that is signed
// for without a click, and a passkey (Chrome's own virtual one) that does not let the next browser in by itself.
const { test, before, after, describe } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e'), Signer = require('../../signer/signer');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bcc-')), log = [], errors = []; let srv, signer, browser, page, old, base;
const admin = (t) => new Promise((ok, no) => http.get({ socketPath: tmp + '/key/admin.sock', path: '/' + encodeURIComponent(t.includes(' ') ? t : t + ' ') }, (r) => { let x = ''; r.on('data', (d) => (x += d)); r.on('end', () => ok(x.trim())); }).on('error', no));
const mail = async () => { const m = JSON.parse(await admin('outbox')); if (m) await admin('outbox-done ' + m.id); return m; };
const banner = (p) => p.evaluate(() => (document.getElementById('browserKeyBanner') || {}).textContent || '');
async function open(b, token) { const p = await b.newPage(); await p.setViewport({ width: 1300, height: 900 }); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept()); await p.goto(base + '/app#/login', { waitUntil: 'domcontentloaded' });
  await p.evaluate((t) => { if (t) localStorage.setItem('token', t); localStorage.setItem('rd_onboarded', '1'); localStorage.setItem('rd_lang', 'en'); }, token); await p.reload({ waitUntil: 'networkidle2' }); return p; }
const press = async (b, m, act) => { const p = await b.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(new RegExp(`https?://\\S+#${act}\\.\\S+`).exec(m.text)[0], { waitUntil: 'load' }); const button = await p.$eval('#b', (x) => !x.hidden && x.textContent); await p.click('#b'); const said = await waitFor(() => p.$eval('#p', (x) => /^(Done|Rejected|Removed)/.test(x.textContent) && x.textContent), 5000); const url = p.url(); await p.close(); return { button, said, url }; };

before(async () => {
  if (SKIP) return; fs.mkdirSync(tmp + '/key'); signer = await Signer.start({ dir: tmp + '/key', socket: tmp + '/s.sock', log: (l) => log.push(l) });
  old = process.env.SIGNER_SOCKET; process.env.SIGNER_SOCKET = tmp + '/s.sock'; srv = await startServer('browser-check', (port) => ({ APP_URL: 'http://localhost:' + port })); base = srv.base.replace('127.0.0.1', 'localhost');
  await admin('browser-links ' + base); await admin('browser-check watch'); browser = await launch(['--host-resolver-rules=MAP lan.example 127.0.0.1']);
});
after(async () => { try { await browser.close(); } catch { /* */ } if (srv) srv.stop(); if (signer) await signer.stop(); if (old === undefined) delete process.env.SIGNER_SOCKET; else process.env.SIGNER_SOCKET = old; fs.rmSync(tmp, { recursive: true, force: true }); });

describe('The browser check in Chrome', { skip: SKIP }, () => {
  test('the banner shows the same code as the email, and goes away after the click there', async () => {
    page = await open(browser, srv.token); assert.ok(await waitFor(async () => /Approve this browser/.test(await banner(page)), 8000), 'banner'); const m = await mail(), code = /Code: ([0-9A-F]{3}-[0-9A-F]{3})/.exec(m.text)[1]; assert.ok((await banner(page)).includes(code));
    const r = await press(browser, m, 'add'); assert.equal(r.button, 'Add this browser'); assert.match(r.said, /^Done/); assert.ok(!r.url.includes('add.'), 'the secret does not stay in the address bar'); assert.ok(await waitFor(async () => !(await banner(page)), 15000), 'banner gone by itself');
    const probe = await page.evaluate(async () => { const ask = (r) => { (window.keep ||= []).push(r); return new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('blocked')); }); };
      const d = await ask(indexedDB.open('st-browser-key')), k = await ask(d.transaction('k').objectStore('k').get('key')); d.close(); try { await crypto.subtle.exportKey('pkcs8', k.privateKey); return 'copied'; } catch (e) { return e.name; } }); assert.equal(probe, 'InvalidAccessError', 'the key cannot be copied out');
  });
  test('an upload in the dashboard is signed for by itself', async () => {
    assert.match(await admin('browser-check on'), /is on/); await page.goto(base + '/app#/content', { waitUntil: 'networkidle2' }); const f = tmp + '/x.png'; fs.writeFileSync(f, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const n = log.filter((x) => /^PROOF|PROOF /.test(x)).length; await page.waitForSelector('#fileInput'); await (await page.$('#fileInput')).uploadFile(f); assert.ok(await waitFor(() => log.filter((x) => /PROOF /.test(x)).length > n, 15000), log.slice(-5).join('\n'));
  });
  test('something in a playlist that this page did not put there is named, and signed for only after a click', async () => {
    const call = async (m, p, b) => { const r = await fetch(srv.base + p, { method: m, headers: { Authorization: 'Bearer ' + srv.token, ...(b instanceof FormData ? {} : { 'Content-Type': 'application/json' }) }, body: b instanceof FormData ? b : JSON.stringify(b) }); assert.ok(r.ok, p + ' ' + r.status); return r.json(); };
    const fd = new FormData(); fd.append('file', new Blob([Buffer.concat([fs.readFileSync(tmp + '/x.png'), Buffer.from('slipped')])], { type: 'image/png' }), 'slipped.png'); const j = await call('POST', '/api/content', fd), id = (Array.isArray(j) ? j[0] : j.items ? j.items[0] : j.content || j).id;
    const list = (await call('POST', '/api/playlists', { name: 'L' })).id; await call('POST', `/api/playlists/${list}/items`, { content_id: id }); await new Promise((r) => setTimeout(r, 1000)); const proofs = () => log.filter((x) => /PROOF /.test(x)).length;
    const n = proofs(); await page.evaluate((l) => fetch('/api/playlists/' + l, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('token') }, body: JSON.stringify({ name: 'L2' }) }).then((r) => r.status), list).then((x) => assert.equal(x, 200));
    assert.ok(await waitFor(async () => /not added by you \(1\): slipped\.png/.test(await banner(page)), 8000), await banner(page)); assert.equal(proofs(), n, 'nothing signed yet');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT }); await page.click('#browserKeyBanner button'); assert.ok(await waitFor(() => proofs() > n, 5000)); assert.ok(await waitFor(async () => !(await banner(page)), 5000)); await new Promise((r) => setTimeout(r, 7000)); assert.equal(await banner(page), '', 'not asked again');
  });
  test('a passkey made in settings is known to the signer, and the next browser still waits for the email', async () => {
    const cdp = await page.createCDPSession(); await cdp.send('WebAuthn.enable'); const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await page.goto(base + '/app#/settings', { waitUntil: 'networkidle2' }); await page.waitForSelector('#passkeyAddBtn', { timeout: 10000 }); await page.evaluate(() => document.getElementById('passkeyAddBtn').click()); await page.type('#passkeyPassword', srv.password || 'Passw0rd123'); await page.evaluate(() => document.getElementById('passkeyCreateBtn').click());
    assert.ok(await waitFor(() => log.some((x) => /PASSKEY added/.test(x)), 10000), 'vouched for: ' + log.slice(-3).join('\n')); assert.match((await mail()).subject, /passkey was added/); const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId }); assert.equal(credentials.length, 1);
    const other = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser), p = await other.newPage(); p.on('pageerror', (e) => errors.push(e.message)); const c2 = await p.createCDPSession(); await c2.send('WebAuthn.enable'); const a2 = await c2.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await c2.send('WebAuthn.addCredential', { authenticatorId: a2.authenticatorId, credential: credentials[0] }); await p.goto(base + '/app#/login', { waitUntil: 'networkidle2' }); // Chrome's virtual passkey may answer the autofill offer by itself before there is anything to click.
    await waitFor(() => p.evaluate(() => { if (localStorage.getItem('token')) return true; const b = document.getElementById('passkeyLoginBtn'); if (b && b.offsetParent) { b.click(); return true; } return false; }), 10000);
    assert.ok(await waitFor(() => p.evaluate(() => !!localStorage.getItem('token')), 10000), 'signed in'); assert.ok(await waitFor(() => log.some((x) => /BROWSER .* waits/.test(x)), 8000), log.slice(-4).join('\n')); const m = await mail(); assert.match(m.subject, /Approve a new browser/); await new Promise((r) => setTimeout(r, 1500)); assert.match(await banner(p), /Approve this browser/);
    assert.match((await press(browser, m, 'reject')).said, /^Rejected/); await p.reload({ waitUntil: 'networkidle2' }); assert.ok(await waitFor(async () => /was rejected/.test(await banner(p)), 8000), 'told that it was rejected');
  });
  test('an API key made in the dashboard is made known to the signer, and forgotten when it is removed', async () => {
    await page.goto(base + '/app#/content', { waitUntil: 'networkidle2' }); await waitFor(async () => !(await banner(page)), 5000);
    const id = await page.evaluate(async () => { const { api } = await import('/js/api.js'); return (await api.createToken({ name: 'from chrome', scope: 'write' })).id; }); assert.ok(await waitFor(() => log.some((x) => /API KEY added/.test(x)), 8000), log.slice(-3).join('\n')); assert.match((await mail()).subject, /API key was added/);
    await page.evaluate(async (i) => { const { api } = await import('/js/api.js'); await api.revokeToken(i); }, id); assert.ok(await waitFor(() => log.some((x) => /API KEY removed/.test(x)), 5000));
  });
  test('a dashboard opened over plain http works as always; it is only told something where content is really held', async () => {
    const lan = base.replace('localhost', 'lan.example'), p = await browser.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(lan + '/app#/login', { waitUntil: 'domcontentloaded' }); await p.evaluate((t) => { localStorage.setItem('token', t); localStorage.setItem('rd_onboarded', '1'); localStorage.setItem('rd_lang', 'en'); }, await page.evaluate(() => localStorage.getItem('token')));
    assert.equal(await p.evaluate(() => window.isSecureContext), false); const plain = () => p.evaluate(() => /native code/.test(window.fetch.toString())), made = () => p.evaluate(async () => { const { api } = await import('/js/api.js'); return !!(await api.createToken({ name: 'http', scope: 'write' })).id; });
    for (const m of ['off', 'watch']) { await admin('browser-check ' + m); await p.reload({ waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 500)); assert.equal(await banner(p), '', m); assert.ok(await plain(), m + ': nothing is hooked in'); assert.ok(await made(), m); }
    await admin('browser-check on'); await p.reload({ waitUntil: 'networkidle2' }); assert.ok(await waitFor(async () => /not opened over https/.test(await banner(p)), 6000)); assert.ok(await made()); await p.close();
  });
  test('no script errors on the way', () => assert.deepEqual(errors, []));
});
