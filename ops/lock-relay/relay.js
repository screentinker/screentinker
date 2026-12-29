'use strict';
/*
 * The lock service. Runs somewhere that is NOT the main server. It holds no key: it can only pass
 * on a note the owner's emergency key signed, so taking it over lets an attacker stay silent, nothing more.
 *   GET  /v1/note?after=&d=<random id>&org=<customer tag>&oafter=&r=   long poll: the first note this screen lacks, or 204
 *        &bad=pur:3:120  (optional) this screen refused things: what, how often, first how many seconds ago. The owner is told.
 *   POST /v1/note                                 a signed note (from the owner's tool, or the printed QR page)
 *   GET  /v1/status                               what is in force and how many screens have applied it
 *   GET  /                                        the page the printed QR code opens
 */
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path'), S = require('./sig');
const PAGE = `<!doctype html><meta name=viewport content="width=device-width"><title>Emergency lock</title><style>body{font:18px system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem}button{font:inherit;padding:1rem;width:100%;background:#b00020;color:#fff;border:0;border-radius:8px}</style>
<h1>Emergency lock</h1><p id=t>Open this page by scanning the printed code.</p><button id=b hidden>Lock all hosted screens</button><script>
let n;try{n=JSON.parse(atob(location.hash.slice(1).replace(/-/g,'+').replace(/_/g,'/')));JSON.parse(n.m)}catch(e){}
if(n){t.textContent='Screens will keep showing what they already have and ignore the server until the owner sends the all-clear. The owner is alerted.';b.hidden=false}
b.onclick=async()=>{b.disabled=true;try{const r=await fetch('/v1/note',{method:'POST',body:JSON.stringify(n)});t.textContent=(await r.json()).message}catch(e){t.textContent='Could not send. Check the connection and try again.';b.disabled=false}}</script>`;
exports.start = ({ port = 0, host = '127.0.0.1', file, emergencyPub, sparePub, alert = () => {}, tell = null, watch = {}, hold = 50e3, maxWaiting = 20000 }) => {
  const seen = exports.refusals({ tell, ...watch });
  // One slot per kind: 'hosted' (everyone), 'org:<tag>' (one customer), 'retire' (the main release key is cancelled).
  let notes = {}; try { notes = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const waiting = new Set(), applied = new Map(), info = (k) => (Object.hasOwn(notes, k) ? JSON.parse(notes[k].m) : { serial: 0 });
  const lacks = (q) => (notes.retire && !q.r ? notes.retire : info('hosted').serial > q.after ? notes.hosted : q.org && info('org:' + q.org).serial > q.oafter ? notes['org:' + q.org] : null);
  const count = (k, d) => { if (!Object.hasOwn(notes, k)) return; if (!applied.has(k)) applied.set(k, new Set()); if (applied.get(k).size < 2e5) applied.get(k).add(d); };
  const json = (r, code, o) => { r.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); r.end(JSON.stringify(o)); };
  const publish = (n) => { let o, k; const spare = !!(n && sparePub && S.verify('note', n.m, n.sig, sparePub)); if (!n || !(spare || S.verify('note', n.m, n.sig, emergencyPub))) return [403, 'This is not signed by the emergency key.'];
    try { o = JSON.parse(n.m); } catch { return [400, 'bad note']; } if (!Number.isSafeInteger(o.serial)) return [400, 'bad note'];
    if (spare) { if (o.type !== 'retire-release') return [403, 'The spare release key can only cancel the main one.']; k = 'retire'; } else { k = String(o.scope); if (!['lock', 'unlock'].includes(o.type) || !(k === 'hosted' || /^org:[0-9a-f]{16}$/.test(k))) return [400, 'bad note']; }
    if (Object.hasOwn(notes, k) && n.m === notes[k].m) return [200, 'Already in force.']; if (o.serial <= info(k).serial) return [409, 'This code was already used up. Ask the owner for a new one.'];
    const next = { ...notes, [k]: { m: n.m, sig: n.sig } }; fs.writeFileSync(file + '.tmp', JSON.stringify(next)); fs.renameSync(file + '.tmp', file); notes = next; applied.delete(k); for (const f of [...waiting]) f(true); try { alert(o); } catch (e) { console.error('alert failed', e.message); } return [200, spare ? 'Sent. The main release key is cancelled.' : k !== 'hosted' ? (o.type === 'lock' ? 'Sent. That customer is being frozen now.' : 'Sent. That customer is released.') : o.type === 'lock' ? 'Sent. Screens are locking now.' : 'All-clear sent.']; };
  const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x');
    if (q.method === 'GET') { r.setHeader('Access-Control-Allow-Origin', '*'); r.setHeader('Access-Control-Expose-Headers', 'Retry-After'); }   // players that are web apps; the notes are public
    if (q.method === 'GET' && u.pathname === '/v1/note') { const g = (n) => u.searchParams.get(n) || '', d = g('d').slice(0, 40), w = { after: Number(g('after')) || 0, oafter: Number(g('oafter')) || 0, r: g('r') === '1', org: /^[0-9a-f]{16}$/.test(g('org')) ? g('org') : '' };
      if (d && g('bad')) seen.report(d, g('bad'), w.org, q.headers['x-real-ip'] || q.socket.remoteAddress); if (d) { if (w.after === info('hosted').serial) count('hosted', d); if (w.org && w.oafter === info('org:' + w.org).serial) count('org:' + w.org, d); if (w.r) count('retire', d); } if (lacks(w)) return json(r, 200, lacks(w)); if (g('now') === '1') { r.writeHead(204); return r.end(); }   // a player starting up: answer at once
      if (waiting.size >= maxWaiting) { r.writeHead(204, { 'retry-after': '60' }); return r.end(); }
      const done = (woken) => { if (woken === true && !lacks(w)) return; waiting.delete(done); clearTimeout(t); if (r.writableEnded || r.destroyed) return; if (lacks(w)) json(r, 200, lacks(w)); else { r.writeHead(204); r.end(); } }; const t = setTimeout(done, hold); waiting.add(done); r.on('close', () => { waiting.delete(done); clearTimeout(t); }); return; }
    if (q.method === 'POST' && u.pathname === '/v1/note') { let b = ''; q.on('data', (x) => { b += x; if (b.length > 4096) q.destroy(); }); return q.on('end', () => { let n = null; try { n = JSON.parse(b); } catch { /* refused below */ } const [code, message] = publish(n); json(r, code, { message }); }); }
    if (q.method === 'GET' && u.pathname === '/v1/status') { const n = (k) => (applied.get(k) || new Set()).size, o = info('hosted'), frozen = Object.keys(notes).filter((k) => k.startsWith('org:') && info(k).type === 'lock');
      return json(r, 200, { state: o.type || 'none', id: o.id || null, applied: n('hosted'), frozen_customers: frozen.map((k) => ({ customer: k.slice(4), applied: n(k) })), release_key_cancelled: !!notes.retire, waiting: waiting.size }); }
    if (q.method === 'GET' && u.pathname === '/') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' }); return r.end(PAGE); }
    r.writeHead(404); r.end(); });
  return new Promise((ok) => srv.listen(port, host, () => ok({ port: srv.address().port, seen, stop: () => new Promise((x) => { seen.stop(); srv.close(x); srv.closeAllConnections(); }) })));
};
/**
 * Screens that refuse what their server sends say so here, because a hacked server would keep it quiet. One message per
 * incident, a new one only when it has grown a lot, and one when it is over. Anybody can send a false report, so this only
 * ever informs: nothing here can lock a screen. Kept in memory, no addresses: networks are counted by a scrambled number.
 */
exports.refusals = ({ tell, collect = 60e3, windowMs = 10 * 60e3, quiet = 30 * 60e3, every = 30e3, perDay = 12, max = 50000, tz = process.env.ALERT_TZ || 'UTC' } = {}) => {
  const salt = crypto.randomBytes(16), screens = new Map(); let open = null, sent = [];
  const net = (ip) => { ip = String(ip || '').replace(/^::ffff:/, ''); return crypto.createHash('sha256').update(salt).update(ip.includes(':') ? ip.split(':').slice(0, 3).join(':') : ip.split('.').slice(0, 3).join('.')).digest('hex').slice(0, 12); };
  const report = (d, bad, org, ip) => { const now = Date.now(), codes = {}; let first = now;
    for (const x of String(bad).slice(0, 400).split(',')) { const m = /^([pwfcm][us][ro]):(\d{1,6}):(\d{1,6})$/.exec(x); if (!m) continue; codes[m[1]] = Number(m[2]); first = Math.min(first, now - Math.min(Number(m[3]), 86400) * 1e3); }
    if (!Object.keys(codes).length || (!screens.has(d) && screens.size >= max)) return false;
    const o = screens.get(d); screens.set(d, { at: now, first: o ? Math.min(o.first, first) : first, codes: { ...(o && o.codes), ...codes }, org, net: net(ip) }); return true; };
  const now = () => { const t = Date.now(); for (const [d, x] of screens) if (t - x.at > windowMs) screens.delete(d); return [...screens.values()]; };
  const say = (text) => { const t = Date.now(); sent = sent.filter((x) => t - x < 86400e3); if (sent.length >= perDay) return; sent.push(t); if (sent.length === perDay) text += '\n(That was message ' + perDay + ' today. No more of these until tomorrow.)'; if (tell) tell(text); };
  const look = () => { const list = now(), t = Date.now(), n = list.length;
    if (!n) { if (open && t - open.last > quiet) { if (open.told) say(`\u{1F7E2} No screen has refused anything for ${Math.round(quiet / 60e3)} minutes. It started ${exports.clock(open.first, tz)}, ${open.told} screen${open.told > 1 ? 's' : ''} at most.`); open = null; } return; }
    if (!open) open = { grew: 0, told: 0, first: t, last: t }; open.last = t; open.first = Math.min(open.first, ...list.map((x) => x.first));
    if (n >= Math.max(1, open.told && Math.max(3, open.told * 3))) open.grew = open.grew || t; else open.grew = 0;      // screens report within a minute of each other: count them all first
    if (open.grew && t - open.grew >= collect) { open.grew = 0; open.told = n; say(exports.incident(list, open.first, tz)); } };
  const timer = setInterval(look, every); timer.unref(); return { report, look, stop: () => clearInterval(timer), count: () => now().length };
};
exports.clock = (t, tz) => new Date(t).toLocaleString('en-US', { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
exports.incident = (list, first, tz) => { const n = list.length, s = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`, has = (re) => list.filter((x) => Object.keys(x.codes).some((c) => re.test(c))).length, orgs = new Set(list.map((x) => x.org).filter(Boolean)).size, nets = new Set(list.map((x) => x.net)).size;
  const what = [['p', 'a playlist'], ['w', 'a web page or widget'], ['f', 'a file'], ['c', 'a command'], ['m', 'a move to another server']].map(([k, w]) => [has(new RegExp('^' + k)), w]).filter((x) => x[0]).map((x) => `${w1(x[1])}: ${s(x[0], 'screen')}`).join(', '), wrong = has(/^.s/), shown = has(/o$/);
  const since = new Date(first - 5 * 60e3).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  return [`${n < 3 ? '\u{1F7E0}' : '\u{1F534}'} **${s(n, 'screen')} got something from the server that is not properly signed**`, `Since ${exports.clock(first, tz)}. ${orgs ? s(orgs, 'customer') + ', ' : ''}${s(nets, 'network')}. ${what}.`,
    shown ? `**${s(shown, 'screen')} played it anyway,** because blocking is off there.` : 'They refused it and kept their last good content.',
    wrong ? `On ${s(wrong, 'screen')} the signature or the file was wrong, not just missing. A signer that is switched off does not cause that.` : 'Only signatures are missing. The signer being down, or an upgrade, looks the same: check that first.',
    n < 3 ? 'So few can also be one screen with a problem of its own.' : '', '**What to do**', '1. Did you just upgrade, restart or change something? Then wait for the message that it is over.', '2. Is the signer running, and who logged in to the server?',
    '3. No explanation? Lock first, look later. On your own computer:', '```./emergency.sh lock "screens refuse content" "' + since + '"```', 'Anybody can send a false report, so look before you lock.'].filter(Boolean).join('\n'); };
const w1 = (w) => w.replace(/^an? /, '');
/** Tells the owner, on Discord or Slack (a webhook address). Tries for about ten minutes: an alert must not get lost in a short outage. */
exports.alerter = (url, waits = [2e3, 10e3, 60e3, 180e3, 360e3]) => async (text) => {
  if (!url) return false;
  for (let i = 0; ; i++) {
    let why; try { const r = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10e3), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text, text }) }); await r.arrayBuffer(); if (r.ok) return true; why = 'HTTP ' + r.status; } catch (e) { why = e.name; }   // never the address: it is a secret
    console.error(`alert not delivered (${why})` + (i < waits.length ? ', trying again' : ', giving up')); if (i >= waits.length) return false;
    await new Promise((r) => setTimeout(r, waits[i])); }
};
exports.words = (o) => { const who = o.type === 'retire-release' ? '' : o.scope === 'hosted' ? 'all hosted screens' : 'one customer (' + o.scope + ')';
  return (o.type === 'lock' ? `\u{1F534} EMERGENCY LOCK sent for ${who}. They ignore the server until the all-clear.` : o.type === 'unlock' ? `\u{1F7E2} All-clear sent for ${who}.` : '\u{1F534} The main RELEASE KEY was cancelled.') + `\nId: ${o.id}. If this was not you, the ${o.type === 'retire-release' ? 'spare release' : 'emergency'} key is in the wrong hands.`; };
if (require.main === module) { const dir = process.env.DATA_DIR || '/data', tell = exports.alerter(process.env.ALERT_URL);
  if (process.argv[2] === 'test-alert') exports.alerter(process.env.ALERT_URL, [])('Test from the ScreenTinker lock relay. Nothing was locked.').then((ok) => { console.log(ok ? 'delivered' : process.env.ALERT_URL ? 'NOT delivered' : 'no ALERT_URL set'); process.exit(ok ? 0 : 1); });
  else exports.start({ port: Number(process.env.PORT || 8088), host: process.env.HOST || '0.0.0.0', file: path.join(dir, 'note.json'), emergencyPub: fs.readFileSync(process.env.EMERGENCY_PUB || path.join(__dirname, 'emergency.pub'), 'utf8'), sparePub: process.env.EMERGENCY_PUB && !process.env.SPARE_PUB ? null : fs.readFileSync(process.env.SPARE_PUB || path.join(__dirname, 'spare.pub'), 'utf8'),   // a self-hosted relay has only its own key
    tell: (text) => { console.log('REFUSALS ' + text.split('\n')[0]); tell(text); }, alert: (o) => { console.log(`NOTE ${o.type} ${o.id}`); tell(exports.words(o)); } }).then((s) => console.log('lock relay on ' + s.port + (process.env.ALERT_URL ? ', alerts on' : ', NO alerts: ALERT_URL is not set'))); }
