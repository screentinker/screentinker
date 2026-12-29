#!/usr/bin/env node
'use strict';
/*
 * The whole Roku app in brs-node against a real server, a real signer and a real lock service, with keys made for this run.
 *
 *   node roku/tests/run-signing.js            about four minutes; needs what run-app.js needs (port 8060 is free, server deps)
 *
 * Signed playlists, an unsigned and an altered one, a swapped file, an unsigned command, the lock, a restart in the lock and
 * the all-clear, then the same app on a self-hosted server that does not sign. The app under test is a copy with other keys;
 * "is this server ours" says yes to 127.0.0.1 in that copy. brs-node decodes nothing: this shows what the player asks for and
 * puts on a Poster, and its times are not a Roku's.
 */
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn, spawnSync } = require('child_process');
const { start, packageApp, REPO } = require('./lib/st-server'), { fixBrsNode } = require('./lib/brs-fixes');
const S = require(REPO + '/signer/sig'), Signer = require(REPO + '/signer/signer'), Relay = require(REPO + '/ops/lock-relay/relay');
const BRS_CLI = process.env.BRS_CLI || path.join(REPO, 'roku/node_modules/brs-node/bin/brs.cli.js'), PICS = REPO + '/ops/signing-lab/pics/';
const t0 = Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), strip = (k) => k.replace(/-----.*?-----|\s/g, '');
let bad = 0; const T = (n, ok, i) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${i ? '  [' + String(i).slice(0, 180) + ']' : ''}`); };

(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'st-roku-sig-')), stops = [], K = { emergency: S.newKey(), main: S.newKey(), spare: S.newKey() };
  let srv, brs, lines = [], from = 0;
  const listen = (h, where = [0, '127.0.0.1']) => new Promise((ok) => { const s = http.createServer(h); s.listen(...where, () => ok(s)); stops.push(() => { s.closeAllConnections(); s.close(); }); });
  const until = async (re, ms = 40000) => { for (const t = Date.now(); ;) { const i = lines.findIndex((l, k) => k >= from && re.test(l)); if (i >= 0) return lines[i]; if (Date.now() - t > ms) return ''; await sleep(100); } };
  const now = () => { from = lines.length; }, since = (re) => lines.slice(from).filter((l) => re.test(l));
  try {
    // signer, with a tap in front that can be shut or can alter what it says
    const key = work + '/key', sock = work + '/s.sock'; fs.mkdirSync(key);
    let sg = await Signer.start({ dir: key, socket: sock, log: () => {} }); await sg.stop();
    const cm = JSON.stringify({ pub: fs.readFileSync(key + '/pub.pem', 'utf8') }); fs.writeFileSync(key + '/cert.json', JSON.stringify({ manifest: cm, sig: S.sign('cert', cm, K.main.privateKey) }));
    sg = await Signer.start({ dir: key, socket: sock, log: () => {} }); stops.push(() => sg.stop());
    let mode = 'on';
    await listen((q, r) => { const c = []; q.on('data', (d) => c.push(d)); q.on('end', () => { if (mode === 'off') return r.destroy(); const x = http.request({ socketPath: sock, path: q.url, method: 'POST', agent: false }, (a) => { const o = []; a.on('data', (d) => o.push(d)); a.on('end', () => { let s = Buffer.concat(o).toString(); if (mode === 'tamper' && q.url === '/sign') { const j = JSON.parse(s), m = JSON.parse(j.m); m.payload.assignments.pop(); j.m = JSON.stringify(m); s = JSON.stringify(j); } r.end(s); }); }); x.on('error', () => r.destroy()); x.end(Buffer.concat(c)); }); }, [work + '/tap.sock']);
    const admin = (c) => new Promise((ok) => http.get({ socketPath: key + '/admin.sock', path: '/' + encodeURIComponent(c), agent: false }, (x) => { x.resume(); x.on('end', ok); }));
    // Lock service. It answers at once instead of holding on: one held request stops every thread of the simulator.
    const relay = await Relay.start({ file: work + '/notes.json', emergencyPub: K.emergency.publicKey, sparePub: K.spare.publicKey, maxWaiting: 0 }); stops.push(() => relay.stop());
    let shut = false; const asked = [], front = await listen((q, r) => { if (shut) return r.destroy(); asked.push(q.url); http.get({ port: relay.port, host: '127.0.0.1', path: q.url, agent: false }, (a) => { r.writeHead(a.statusCode, { ...a.headers, 'retry-after': '3' }); a.pipe(r); }).on('error', () => r.destroy()); });
    let serial = Date.now(); const note = (type, more) => { const m = JSON.stringify({ v: 1, ...more, type, scope: 'hosted', serial: ++serial, id: 'EM' }); return fetch(`http://127.0.0.1:${relay.port}/v1/note`, { method: 'POST', body: JSON.stringify({ m, sig: S.sign('note', m, K.emergency.privateKey) }) }); };
    // The simulator does one transfer at a time: a pong can wait behind a held GET that waits for the pong. A Roku does both at
    // once. A short timeout makes the server close such a session, and the player registers again.
    srv = await start({ env: { SIGNER_SOCKET: work + '/tap.sock', PING_TIMEOUT: '12000' } }); await srv.admin();
    // A hacked server: the same, but its files can be swapped.
    let swap = false, swapped = 0; const up = new URL(srv.base), got = [];
    const web = await listen((q, r) => { if (/\/uploads\/content\//.test(q.url)) { got.push(q.url); if (swap) { swapped++; r.writeHead(200, { 'content-type': 'image/png' }); return r.end(fs.readFileSync(PICS + 'a3.png')); } } const x = http.request({ host: up.hostname, port: up.port, method: q.method, path: q.url, headers: { ...q.headers, host: up.host }, agent: false }, (a) => { r.writeHead(a.statusCode, a.headers); a.pipe(r); }); x.on('error', () => r.destroy()); q.pipe(x); });
    const base = `http://127.0.0.1:${web.address().port}`;

    // the app, with this run's keys
    packageApp(work); fixBrsNode(BRS_CLI);
    const pack = (ours) => { const f = work + '/app/source/lib/', edit = (n, fn) => { const a = fs.readFileSync(f + n, 'utf8'), b = fn(a); if (a === b) throw new Error('nothing to change in ' + n); fs.writeFileSync(f + n, b); };
      if (ours) { const ks = [K.emergency, K.main, K.spare].map((x) => strip(x.publicKey)), us = [`http://127.0.0.1:${front.address().port}`, 'http://127.0.0.1:9']; edit('trustkeys.brs', (s) => s.replace(/MFkw[A-Za-z0-9+/]{118}==/g, () => ks.shift()).replace(/https:\/\/lock\.[a-z.]+/g, () => us.shift())); edit('trustguard.brs', (s) => s.replace('h = "screentinker.com"', 'h = "127.0.0.1"')); } else edit('trustguard.brs', (s) => s.replace('h = "127.0.0.1"', 'h = "screentinker.com"'));
      fs.rmSync(work + '/app.zip', { force: true }); if (spawnSync('zip', ['-qr', work + '/app.zip', '.'], { cwd: work + '/app' }).status) throw new Error('zip'); };
    pack(true);
    const launch = async (args, home) => { if (brs) { brs.kill('SIGKILL'); await sleep(500); } lines = []; from = 0; let buf = '', pressed = false; fs.mkdirSync(home, { recursive: true });
      brs = spawn(process.execPath, [BRS_CLI, '-c', '0', '-g', 'warning', '-e', '-y', '-k', args, work + '/app.zip'], { cwd: work, env: { ...process.env, XDG_DATA_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
      const on = (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const l = buf.slice(0, i).trimEnd(); buf = buf.slice(i + 1); lines.push(l); if (process.env.V) console.log('  roku> ' + l); if (!pressed && /waiting for OK/.test(l)) { pressed = true; setTimeout(() => fetch('http://127.0.0.1:8060/keypress/Select', { method: 'POST' }).catch(() => {}), 500); } } }; brs.stdout.on('data', on); brs.stderr.on('data', on); };
    const ids = {}, put = async (p) => { ids[p] = (await srv.upload(PICS + p + '.png', 'image/png')).id; return { content_id: ids[p], duration_sec: 3 }; };
    const text = await srv.widget('text', 'A page', { html: '<b>x</b>' }), clock = await srv.widget('clock', 'Clock', { timezone: 'America/Chicago', locale: 'en-US' });
    const LOCAL = /zone_0: on screen cachefs:\/st-media\//, REMOTE = /on screen http/;

    await launch('server=' + base, work + '/home');
    const code = ((await until(/pairing: code \d{6}/, 60000)) || '').slice(-6); T('starts and shows its code', /^\d{6}$/.test(code), code);
    T('asks the lock service once it knows the server is ours', asked.length > 0);
    const dev = await srv.pairAndAssign(code, [await put('a1'), await put('a2'), { widget_id: text.id, duration_sec: 3 }, { widget_id: clock.id, duration_sec: 3 }]), plId = (await srv.api('/devices/' + dev)).playlist_id;
    const add = async (it) => { now(); await srv.api(`/assignments/device/${dev}`, { method: 'POST', body: JSON.stringify(it) }); await srv.api(`/playlists/${plId}/publish`, { method: 'POST', body: '{}' }); };
    T('signed playlist accepted', !!await until(/signing: signature ok/, 60000)); T('not blocking: pictures come straight from the server, as always', !!await until(REMOTE, 30000) && !lines.some((l) => LOCAL.test(l)), since(REMOTE)[0]);
    now(); await note('lock', {}); T('a lock without blocking: only checked files from then on', !!await until(/note from the lock service: lock/, 60000) && !!await until(LOCAL, 60000)); now(); await sleep(8000); T('and nothing straight from the server', !!since(LOCAL).length && !since(REMOTE).length, since(REMOTE)[0]);
    now(); await note('unlock'); T('all-clear without blocking: straight from the server again', !!await until(/note from the lock service: unlock/, 60000) && !!await until(REMOTE, 60000));
    mode = 'off'; await sleep(200); await add(await put('b1')); T('not blocking: an unsigned playlist plays and is reported', !!await until(/would refuse this playlist: it is not signed/) && !!await until(/payload: items=5/));
    mode = 'on'; await sleep(1000); await admin('enforce on'); await add(await put('b2')); T('blocking comes with a signature', !!await until(/payload: items=6/, 60000), since(/signing:/).join(' | '));
    now(); T('now pictures come from checked files', !!await until(LOCAL), since(LOCAL)[0]); await sleep(15000); T('and only from those', !since(REMOTE).length && !since(/tmp:\/st\//).length);
    T('a page drawn by the server is skipped, and said once', lines.filter((l) => /skipping .*cannot be checked/.test(l)).length === 1, lines.find((l) => /cannot be checked/.test(l))); T('a clock drawn here still runs', !!since(/native clock/).length || !!await until(/native clock/));
    now(); await srv.api(`/devices/${dev}/command`, { method: 'POST', body: JSON.stringify({ type: 'screen_off' }) }).catch((e) => console.log('  ' + e.message)); T('a signed command is obeyed', !!await until(/command: screen_off/, 20000)); await srv.api(`/devices/${dev}/command`, { method: 'POST', body: JSON.stringify({ type: 'screen_on' }) }).catch(() => {}); await until(/command: screen_on/, 20000);
    mode = 'tamper'; await add(await put('c1')); T('altered playlist refused, the old one stays', !!await until(/REFUSED this playlist: bad signature/) && !since(/payload: items/).length, since(/signing:/)[0]);
    mode = 'on'; swap = true; await add({ widget_id: clock.id, duration_sec: 2 }); T('a swapped file is refused', !!await until(new RegExp('REFUSED this file, it is not the signed one: ' + ids.c1)) && swapped > 0); await sleep(12000); T('and never shown, never fetched in a loop', !since(REMOTE).length && swapped === 1, swapped + ' fetches'); swap = false;
    const next = since(/zone_0: next/).length; T('the rest keeps playing at its own pace', next > 1 && next < 15, next + ' items in about 12 s');
    mode = 'off'; await add({ widget_id: clock.id, duration_sec: 2 }); T('blocking: an unsigned playlist is refused', !!await until(/REFUSED this playlist: it is not signed/) && !since(/payload: items/).length);
    now(); await srv.api(`/devices/${dev}/command`, { method: 'POST', body: JSON.stringify({ type: 'screen_off' }) }).catch(() => {}); T('blocking: an unsigned command is refused', !!await until(/REFUSED screen_off: it is not signed/, 20000) && !since(/command: screen_off/).length);
    mode = 'on'; await sleep(1000);
    T('refusals are told to the lock service', asked.some((u) => /[&]bad=[a-z,:0-9]*[pf][us]r:/.test(u)), (asked.filter((u) => /bad=/.test(u)).pop() || '').replace(/.*bad=/, ''));
    now(); await note('lock', {}); T('a lock arrives by itself', !!await until(/note from the lock service: lock/, 60000)); T('it plays what it had from before', !!await until(/payload: items=[1-9]/) && !!await until(LOCAL), since(/payload: items/)[0]);
    await add({ widget_id: clock.id, duration_sec: 2 }); await sleep(8000); T('locked: nothing new from the server', !since(/payload: items/).length && !since(REMOTE).length);

    await launch('x=1', work + '/home'); T('locked after a restart', !!await until(/payload: items=\d/, 60000) && !lines.some((l) => /pairing: code/.test(l)), lines.find((l) => /payload:/.test(l))); T('asks the lock service before it connects', !!await until(/before playing: lock service reached/), lines.find((l) => /before playing/.test(l))); await until(/handshake ok/); await sleep(6000); T('still nothing from the server', lines.filter((l) => /payload: items/.test(l)).length === 1);
    now(); await note('unlock'); T('all-clear: plays the server again', !!await until(/note from the lock service: unlock/, 60000) && !!await until(/payload: items=\d\d/, 60000) && !!await until(LOCAL, 60000), since(/payload: items/)[0]);
    const errs = () => lines.filter((l) => /BRIGHTSCRIPT: ERROR|Runtime Error|CRASH/i.test(l)); T('no script errors', !errs().length, errs()[0]);

    // paired and lockable, but no lock service ever answered this one: it does not wait for one
    const reg = work + '/home/brs-cli/registry.json', was = fs.readFileSync(reg, 'utf8'), un = was.replace(/\\*"heard\\*":true,?/, ''); T('it is remembered that a lock service answered', un !== was);
    fs.mkdirSync(work + '/home3/brs-cli', { recursive: true }); fs.writeFileSync(work + '/home3/brs-cli/registry.json', un); shut = true;
    await launch('x=1', work + '/home3'); T('never heard of a lock service: plays at once', !!await until(/payload: items=\d\d/, 60000) && !lines.some((l) => /before playing/.test(l)), lines.find((l) => /before playing/.test(l))); shut = false;

    // a self-hosted server that does not sign: as always, and no new address is contacted
    const plain = await start({ env: { SIGNER_SOCKET: '' } }); stops.push(() => plain.stop()); await plain.admin(); pack(false); asked.length = 0;
    await launch('server=' + plain.base, work + '/home2'); const c2 = ((await until(/pairing: code \d{6}/, 60000)) || '').slice(-6), img = await plain.upload(PICS + 'a1.png', 'image/png'); await plain.pairAndAssign(c2, [{ content_id: img.id, duration_sec: 3 }]);
    T('self-hosted without a signer: plays as always', !!await until(REMOTE, 60000), since(REMOTE)[0]); await sleep(5000); T('nothing about signing, no lock service', !lines.some((l) => /signing:/.test(l)) && !asked.length, lines.find((l) => /signing:/.test(l))); T('no script errors there', !errs().length, errs()[0]);
  } catch (e) { bad++; console.log('CRASH ' + e.stack); }
  if (bad && !process.env.V) for (const l of lines.filter((x) => /^\[st\]|ERROR/.test(x)).slice(-60)) console.log('  roku> ' + l);
  if (brs) brs.kill('SIGKILL'); for (const s of stops.reverse()) await s(); if (srv) await srv.stop(); fs.rmSync(work, { recursive: true, force: true });
  console.log((bad ? bad + ' FAILED' : 'ALL PASSED') + ` in ${Math.round((Date.now() - t0) / 1000)} s`); process.exit(bad ? 1 : 0);
})();
