'use strict';
// The web player packed for an app (scripts/build-signed-player.js), in Chrome, against a real server, signer and lock service that turn hostile.
//   node <folder>/test/packed.js [shell=ios|vega|brightsign] [port=N] [part=files|pages]   (no part = both; the two can run side by side on their own ports)
const fs = require('fs'), os = require('os'), http = require('http'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const L = fs.realpathSync(__dirname + '/..'), D = L + '/st-lab', SD = D + '/server', S = require(D + '/signer/sig'), Signer = require(D + '/signer/signer'), Relay = require(D + '/ops/lock-relay/relay'), rd = (f) => fs.readFileSync(L + '/' + f, 'utf8');
const ARG = (k, or) => (process.argv.find((x) => x.startsWith(k + '=')) || '=' + or).split('=')[1], SHELL = ARG('shell', 'ios'), PORT = +ARG('port', 4710), PART = ARG('part', ''), base = `http://127.0.0.1:${PORT}`;
let bad = 0, srv, chrome; const t0 = Date.now(), T = (n, ok, i) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${i !== undefined ? '  [' + String(i).slice(0, 600) + ']' : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 20000) => { const t = Date.now(); for (;;) { let v; try { v = await f(); } catch { /* retry */ } if (v || Date.now() - t > ms) return v; await sleep(100); } };
const tmp = fs.mkdtempSync(os.tmpdir() + '/sigpk-'), key = tmp + '/key', stops = [];
(async () => { try {
  // ---- signer, with a tap in front of it: the "hacked server" leaves signatures out or alters what was signed
  fs.mkdirSync(key); let sg = await Signer.start({ dir: key, socket: tmp + '/s.sock', log: () => {} });
  const cm = JSON.stringify({ pub: fs.readFileSync(key + '/pub.pem', 'utf8') }); fs.writeFileSync(key + '/cert.json', JSON.stringify({ manifest: cm, sig: S.sign('cert', cm, rd('offline-key/release.pem')) }));
  await sg.stop(); sg = await Signer.start({ dir: key, socket: tmp + '/s.sock', log: () => {} }); stops.push(() => sg.stop());
  let mode = 'on', pageMode = 'on';
  const call = (b, p) => new Promise((ok, no) => { const q = http.request({ socketPath: tmp + '/s.sock', path: p, method: 'POST', agent: false }, (r) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => ok(Buffer.concat(c).toString())); }); q.on('error', no); q.end(b); });
  const tap = http.createServer((q, r) => { const c = []; q.on('data', (d) => c.push(d)); q.on('end', async () => {
    if (mode === 'off' || (pageMode === 'off' && q.url === '/page')) return r.destroy(); let a = await call(Buffer.concat(c).toString(), q.url);
    if (mode === 'tamper' && q.url === '/sign') { const x = JSON.parse(a), m = JSON.parse(x.m); m.payload.assignments.pop(); x.m = JSON.stringify(m); a = JSON.stringify(x); }
    if (pageMode === 'tamper' && q.url === '/page') { const x = JSON.parse(a), m = JSON.parse(x.m); m.html = m.html.replace('</body>', '<b>HACKED</b></body>'); x.m = JSON.stringify(m); a = JSON.stringify(x); }
    r.end(a); }); }); await new Promise((r) => tap.listen(tmp + '/tap.sock', r)); stops.push(() => { tap.closeAllConnections(); tap.close(); });
  const admin = (c) => new Promise((ok) => http.get({ socketPath: key + '/admin.sock', path: '/' + encodeURIComponent(c), agent: false }, (x) => { x.resume(); x.on('end', ok); }));
  const relay = await Relay.start({ port: PORT + 1, host: '127.0.0.1', file: tmp + '/notes.json', emergencyPub: rd('lab-emergency/emergency.pub'), sparePub: rd('spare.pub') }); stops.push(() => relay.stop());
  let serial = Date.now(); const note = (type, more) => { const m = JSON.stringify({ v: 1, ...more, type, scope: 'hosted', serial: ++serial, id: 'EM-' + serial }); return fetch(`http://127.0.0.1:${PORT + 1}/v1/note`, { method: 'POST', body: JSON.stringify({ m, sig: S.sign('note', m, rd('lab-emergency/key.pem')) }) }); };
  // ---- server, content, one paired screen
  const lg = fs.openSync(tmp + '/server.log', 'w'); srv = spawn(process.execPath, ['server.js'], { cwd: SD, stdio: ['ignore', lg, lg], env: { ...process.env, DATA_DIR: tmp + '/data', SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', SIGNER_SOCKET: tmp + '/tap.sock', APP_URL: base } });
  if (!await until(async () => (await fetch(base + '/api/status')).ok, 40000)) throw new Error('no boot');
  const reg = await (await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'pk@lab.test', password: crypto.randomBytes(9).toString('hex') + 'Aa1' }) })).json(), A = { Authorization: 'Bearer ' + reg.token };
  const api = async (m, p, b) => { const q = await fetch(base + '/api' + p, { method: m, headers: { ...A, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b && JSON.stringify(b) }), x = await q.text(); if (!q.ok) throw new Error(`${m} ${p} ${q.status} ${x.slice(0, 200)}`); return JSON.parse(x || '{}'); };
  const pl = await api('POST', '/playlists', { name: 'pk' }), only = async (it) => { for (const x of (await api('GET', `/playlists/${pl.id}`)).items) await api('DELETE', `/playlists/${pl.id}/items/${x.id}`); await put(it); }, publish = () => api('POST', `/playlists/${pl.id}/publish`), put = async (it) => { await api('POST', `/playlists/${pl.id}/items`, { duration_sec: 3, ...it }); await publish(); };
  const upload = async (buf, name, type) => { const fd = new FormData(); fd.append('file', new Blob([buf], { type }), name); const r = await fetch(base + '/api/content', { method: 'POST', headers: A, body: fd }), j = await r.json(); if (!r.ok) throw new Error('upload ' + JSON.stringify(j)); return (Array.isArray(j) ? j[0] : j.items ? j.items[0] : j.content || j).id; };
  const add = async (pic) => { const c = await upload(fs.readFileSync(`${L}/test/pics/${pic}.png`), pic + '.png', 'image/png'); await put({ content_id: c }); return c; };
  const zip = require('./zip');
  await add('a1'); await add('a2');
  const id = crypto.randomUUID(), tok = crypto.randomBytes(32).toString('hex');
  new (require(SD + '/node_modules/better-sqlite3'))(tmp + '/data/db/remote_display.db').prepare("INSERT INTO devices (id,name,status,workspace_id,device_token,client_type,playlist_id,user_id,created_at) VALUES (?,'pk','offline',(SELECT workspace_id FROM playlists WHERE id=?),?,'web',?,?,strftime('%s','now'))").run(id, pl.id, tok, pl.id, reg.user.id);
  // ---- the packed page. On an iPhone its address is the server's; Vega and BrightSign start it as a file on the player.
  const html = require(D + '/scripts/build-signed-player').build(SHELL), OWN = SHELL === 'ios' ? `${base}/player?host=lab` : `file://${tmp}/signed.html?${SHELL === 'brightsign' ? 'platform=brightsign&signed_page=1' : 'host=lab'}&server=${encodeURIComponent(base)}`; fs.writeFileSync(tmp + '/signed.html', html);
  chrome = await require(SD + '/node_modules/puppeteer-core').launch({ executablePath: '/usr/bin/google-chrome', headless: true, userDataDir: tmp + '/chrome', args: ['--mute-audio', '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests']   /* the page is handed in by the test, so Chrome takes it for one from the internet */ });
  const logs = [], asked = []; let page, slow = 0, swap = false, swapped = 0;
  // Now and then Chrome starts a page from a file with an empty localStorage. The player then goes on from its second copy (server/player/kept.js),
  // so the pairing is written here once and every later start has to find it by itself. `lose` makes that happen on purpose: 'empty', or an older state.
  const FILE = /^file:/.test(OWN); let seeded = false, lose = null;
  const open = async () => { if (page && FILE) await sleep(700); await start(); seeded = true; if (!await until(() => page.evaluate(() => typeof StGate !== 'undefined'), 10000)) throw new Error('the player did not start'); };
  const start = async () => { if (page) await page.close(); page = await chrome.newPage(); page.on('console', (m) => logs.push(m.text())); page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message)); await page.setRequestInterception(true);
    page.on('request', (q) => { const u = q.url(); asked.push(u); if (/^http/.test(u) && q.isNavigationRequest() && q.frame() === page.mainFrame()) return q.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      if (swap && /\/uploads\/content\//.test(u)) { swapped++; return q.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: fs.readFileSync(L + '/test/pics/a3.png') }); } return q.continue(); });
    await page.evaluateOnNewDocument((v) => { if (window !== parent) return; window.__stLockUrl = v.lock; if (v.lose) { localStorage.clear(); if (v.lose !== 'empty') Object.keys(v.lose).forEach((k) => localStorage.setItem(k, v.lose[k])); } if (!v.seeded) { localStorage.setItem('rd_web_player', JSON.stringify({ deviceId: v.id, deviceToken: v.tok, serverUrl: v.base, paired: true })); localStorage.setItem('st_trust', JSON.stringify({ hosted: true, heard: true, server: v.base })); } }, { lock: `http://127.0.0.1:${PORT + 1}`, base, id, tok, lose, seeded });
    if (slow) await page.evaluateOnNewDocument((ms) => { const was = IDBFactory.prototype.open; IDBFactory.prototype.open = function (...a) { if (!/^st-signed/.test(a[0])) return was.apply(this, a); const q = was.apply(this, a), o = {}; q.onsuccess = () => setTimeout(() => { o.result = q.result; o.onsuccess(); }, ms); return o; }; }, slow);      // storage that is there, but answers late
    await page.goto(OWN); };
  const ls_ = (k) => page.evaluate((x) => localStorage.getItem(x), k);
  const ls = async (k) => JSON.parse(await page.evaluate((x) => localStorage.getItem(x), k) || 'null'), st = async () => await ls('st_trust') || {}, n = async () => (await ls('rd_playlist_cache') || []).length, said = (re) => logs.some((l) => re.test(l)), last = () => logs.filter((l) => /REFUSED|would refuse/.test(l)).pop();
  const srcs = () => page.evaluate(() => [...document.querySelectorAll('#playerContainer img')].filter((i) => i.naturalWidth > 0).map((i) => i.getAttribute('src')).join(' ')), held = () => page.evaluate(() => Object.keys(StGate.files)), shown = async (c) => page.evaluate((x) => { const k = Object.keys(StGate.files).find((y) => y.startsWith(x)), u = k && StGate.files[k].url; return !!u && [...document.querySelectorAll('#playerContainer img')].some((i) => i.getAttribute('src') === u && i.naturalWidth > 0); }, c);
  const inFrame = async (word) => { for (const f of page.frames()) if (f !== page.mainFrame()) try { if ((await f.evaluate(() => document.body.innerText)).includes(word)) return true; } catch { /* gone */ } return false; };
  // ---- first contact
  await open(); T('asks the lock service before anything plays', !!await until(() => said(/verified before playing: lock service reached/)), logs.find((l) => /verified before/.test(l)));
  T('plays the signed playlist', !!await until(async () => (await st()).seq && await n() === 2), JSON.stringify(await st()).slice(0, 80)); T('from its own checked files', !!await until(async () => /^blob:/.test(await srcs()) && (await held()).length === 2), await srcs());
  T('nothing of the player came from the server', !asked.some((u) => /\/player\/|\/socket\.io\/socket\.io|\/sw(-legacy)?\.js/.test(u)), asked.find((u) => /\/player\/|sw\.js/.test(u)));
  if (PART === 'pages') { await admin('enforce on'); await add('b1'); T('blocking turned on from the signature', !!await until(async () => (await st()).enforce && await n() === 3), await n()); } else {
  mode = 'off'; await add('b1'); T('blocking off: an unsigned playlist plays, and is reported', !!await until(async () => await n() === 3) && said(/would refuse this playlist: it is not signed/), last());
  // ---- blocking on
  mode = 'on'; await admin('enforce on'); await add('b2'); T('blocking turned on from the signature', !!await until(async () => (await st()).enforce && await n() === 4), await n());
  mode = 'off'; await add('a1'); T('unsigned playlist refused', !!await until(() => said(/REFUSED this playlist: it is not signed/)) && await n() === 4, last());
  mode = 'tamper'; await add('a2'); T('altered playlist refused', !!await until(() => said(/REFUSED this playlist: bad signature/)) && await n() === 4, last());
  mode = 'on'; swap = true; const c1 = await add('c1'); T('swapped file refused', !!await until(() => said(new RegExp('REFUSED this file, it is not the signed one: ' + c1))) && swapped > 0, last());
  await sleep(1000); T('and never kept, listed or shown', !(await held()).some((k) => k.startsWith(c1)) && !(await ls('rd_playlist_cache')).some((a) => a.content_id === c1) && !await shown(c1)); swap = false; T('the real one is fetched and shown', !!await until(() => shown(c1), 45000), last());
  }
  if (PART !== 'files') {
  // ---- pages
  const w = await api('POST', '/widgets', { name: 'pk', widget_type: 'text', config: { text: 'WIDGETWORDS', html: 'WIDGETWORDS' } }), wid = (w.widget || w).id;
  await only({ widget_id: wid }); T('a signed widget page is shown from its text', !!await until(() => inFrame('WIDGETWORDS'), 15000), last());
  T('in a closed frame', await page.evaluate(() => [...document.querySelectorAll('#playerContainer iframe')].every((f) => f.hasAttribute('srcdoc') && f.getAttribute('sandbox') === 'allow-scripts')));
  const bnd = await upload(zip('<!doctype html><html><head></head><body><p id="x"></p><script>document.getElementById("x").textContent="BUNDLE"+"WORDS"</script></body></html>'), 'pk.zip', 'application/zip');
  await only({ content_id: bnd }); T('a signed HTML bundle is shown', !!await until(() => inFrame('BUNDLEWORDS'), 15000), last());
  pageMode = 'tamper'; const b2 = await upload(zip('<!doctype html><html><head></head><body>SECONDBUNDLE</body></html>'), 'pk2.zip', 'application/zip'); await put({ content_id: b2 });
  T('an altered bundle page is refused', !!await until(() => said(new RegExp('REFUSED widget ' + b2 + ': bad signature'))), last()); T('and is not in the list the player plays', !(await ls('rd_playlist_cache')).some((a) => a.content_id === b2) && !await inFrame('HACKED'));
  pageMode = 'on'; T('the real one follows by itself', !!await until(() => inFrame('SECONDBUNDLE'), 40000), last());
  // ---- commands
  mode = 'off'; await api('POST', '/pip', { device_id: id, type: 'image', uri: base + '/overlay.png', duration: 1 }); T('unsigned overlay refused', !!await until(() => said(/REFUSED pip-show: it is not signed/)));
  mode = 'on'; const at0 = (await st()).cmd_at || 0; await api('POST', '/pip', { device_id: id, type: 'web', uri: base + '/api/status?overlay', duration: 0 }); T('signed overlay taken', !!await until(async () => ((await st()).cmd_at || 0) > at0));
  // ---- the lock
  await only({ content_id: await upload(fs.readFileSync(L + '/test/pics/a2.png'), 'l.png', 'image/png') }); await add('a1'); await until(async () => /^blob:/.test(await srcs()) && await n() === 2); T('a lock before it: two pictures up', await n() === 2, await n());
  const h0 = await ls('st_trust_history') || []; await note('lock', { since: Date.now() - 1 }); T('lock arrives by itself', !!await until(async () => (await st()).locked)); T('the overlay is taken down', !!await until(() => page.evaluate(() => !document.querySelector('#pipContainer iframe'))));
  T('goes back to a playlist it had', h0.length >= 1 && await n() > 0 && await n() <= h0[h0.length - 1].p.assignments.length, `${await n()} of ${h0.map((e) => e.p.assignments.length)}`); const had = await n(); await add('b2'); await sleep(1500); T('locked: nothing new from the server', await n() === had, had + ' items');
  asked.length = 0; await open(); T('locked after a restart too, still playing its own files', !!await until(async () => /^blob:/.test(await srcs()), 30000) && !!(await st()).locked, await srcs()); T('and the server is asked for no page or file', !asked.some((u) => /\/render\?|\/uploads\/|\/bundle\?/.test(u)), asked.find((u) => /\/render\?|\/uploads\/|\/bundle\?/.test(u)));
  slow = 6000; logs.length = 0; await open(); T('locked, and its storage answers late: its own files come up all the same', !!await until(async () => said(/storage answered late/) && /^blob:/.test(await srcs()), 30000) && await page.evaluate(() => !document.getElementById('stPaused')), JSON.stringify([await srcs(), said(/storage answered late/), await page.evaluate(() => [!!document.getElementById('stPaused'), Object.keys(StGate.files).length]), await n(), logs.slice(0, 40)])); slow = 0;
  await open(); T('and again at the next start', !!await until(async () => /^blob:/.test(await srcs()), 30000), await srcs());
  T('a lock never touches the pairing', (await ls('rd_web_player')).deviceToken === tok); await note('unlock'); T('all-clear: takes playlists again', !!await until(async () => !(await st()).locked && await n() > had, 40000), await n());
  }
  // ---- the server is gone
  srv.kill('SIGKILL'); await sleep(500); await open(); T('no server at all: plays from what it holds', !!await until(async () => /^blob:/.test(await srcs()), 30000), await srcs());
  if (FILE) {
    const all = () => page.evaluate(() => Object.assign({}, localStorage)), trusted = async () => { const x = await st(); return [x.enforce, x.seq, x.hosted].join(); }, was = await trusted(), items = await n(), old = await all();
    lose = 'empty'; logs.length = 0; await open(); T('no server and an empty localStorage: pairing, playlist and trust are put back', !!await until(async () => /^blob:/.test(await srcs()), 30000) && (await ls('rd_web_player')).deviceToken === tok && await n() === items && await trusted() === was && said(/storage: empty, put back/), last());
    lose = null; await page.evaluate(() => { localStorage.setItem('st_lab', 'newer'); localStorage.removeItem('st_trust_safe'); }); await sleep(700);
    lose = old; await open(); T('and an older one is replaced by the newer copy', await ls_('st_lab') === 'newer' && await trusted() === was, last());
    lose = null; await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('rd_web_player')); delete c.deviceId; delete c.deviceToken; localStorage.setItem('rd_web_player', JSON.stringify(c)); });
    lose = 'empty'; await open(); T('a pairing that was removed does not come back', !(await ls('rd_web_player')).deviceToken, last()); lose = null;
  }
  if (SHELL === 'brightsign') {      // which update the player may install: the page checks the offer, the host reads what it wrote down
    const S = require(D + '/signer/sig'), V = await page.evaluate(() => window.__stVersion), mk = (v, key, sha = 'a'.repeat(64)) => { const m = JSON.stringify({ v: 1, kind: 'brightsign', version: v, sha256: sha }); return { version: v, sha256: 'a'.repeat(64), signature: { manifest: m, sig: S.sign('update', m, key) } }; };
    const key = rd('offline-key/release.pem'), offered = (o) => page.evaluate((x) => new Promise((ok) => { const was = window.fetch; window.fetch = (u, y) => (/brightsign\/package/.test(u) ? Promise.resolve({ json: () => Promise.resolve(x) }) : was(u, y)); ScreenTinkerBS.approvePackage = (sha, must) => ok([sha, must]); StGate.checkPackage(); }), o);
    T('BrightSign: a signed newer release is approved', (await offered(mk('99.0.0', key)))[0] === 'a'.repeat(64)); const un = mk('99.0.0', key); delete un.signature;
    const no = [await offered(un), await offered(mk('99.0.0', S.newKey().privateKey)), await offered(mk('99.0.0', key, 'b'.repeat(64))), await offered(mk('0.0.1', key)), await offered(mk(V, key)), await offered({ ...mk(V, key), version: '99.0.0' })];
    T('unsigned, forged, for other bytes, older or the same version again: not approved', no.every((x) => x[0] === ''), JSON.stringify(no.map((x) => x[0].slice(0, 4)))); T('and only reported for now', no.every((x) => x[1] === false));
  }
  T('no page errors', !said(/PAGEERROR/), logs.find((l) => /PAGEERROR/.test(l)) || '');
} catch (e) { bad++; console.log('CRASH ' + e.stack); }
if (chrome) await chrome.close(); if (srv) srv.kill('SIGKILL'); for (const s of stops.reverse()) await s(); if (!bad) fs.rmSync(tmp, { recursive: true, force: true });
console.log((bad ? bad + ' FAILED (kept ' + tmp + ')' : 'ALL PASSED') + ` in ${Math.round((Date.now() - t0) / 1000)} s`); process.exit(bad ? 1 : 0); })();
