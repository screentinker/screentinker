'use strict';
// The browser check, end to end: the real server and the real signer, with browsers that hold real keys. The hostile half is the
// point: what can a server do that is completely in somebody else's hands? It has the signer's socket, and nothing else.
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { spawn } = require('node:child_process'), path = require('node:path'), os = require('node:os'), fs = require('node:fs'), http = require('node:http'), c = require('node:crypto');
const Database = require('better-sqlite3'), io = require('socket.io-client');
const { freePort } = require('./helpers/free-port'), { SoftAuthenticator } = require('./helpers/soft-authenticator');
const Signer = require('../../signer/signer'), S = require('../../signer/sig'), Browsers = require('../../signer/browsers');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bc-')), SOCK = tmp + '/s.sock', PW = 'Passw0rd123';
let BASE, ORIGIN, PORT, proc, signer, db, log = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000) => { const t = Date.now(); for (;;) { const v = await f(); if (v || Date.now() - t > ms) return v; await sleep(60); } };
const over = (socketPath, p, body, method = 'POST') => new Promise((ok, no) => { const q = http.request({ socketPath, path: p, method }, (r) => { let t = ''; r.on('data', (d) => (t += d)); r.on('end', () => { try { ok(JSON.parse(t)); } catch { ok(t.trim()); } }); }); q.on('error', no); q.end(body && JSON.stringify(body)); });
const sock = (p, b) => over(SOCK, p, b), admin = (t) => over(tmp + '/key/admin.sock', '/' + encodeURIComponent(t.includes(' ') ? t : t + ' '), null, 'GET');
const api = async (tok, m, p, b, extra = {}) => { const r = await fetch(BASE + p, { method: m, headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}), 'X-Forwarded-For': `10.${c.randomInt(250)}.${c.randomInt(250)}.7`, ...(b instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...extra }, body: b instanceof FormData ? b : b && JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch { /* not json */ } return { status: r.status, body: j }; };
const must = async (...a) => { const r = await api(...a); assert.ok(r.status < 300, a[2] + ' ' + r.status + ' ' + JSON.stringify(r.body)); return r.body; };
async function mails() { const l = []; for (;;) { const m = await admin('outbox'); if (!m || m === 'null') return l; assert.ok(m.id, 'outbox: ' + JSON.stringify(m)); l.push(m); await admin('outbox-done ' + m.id); } }
const link = (m, act) => { const x = new RegExp(`#${act}\\.([\\w-]+)`).exec(m.text); return x && x[1]; };
/** A browser: its key, and what js/lib/browser-key.js does with it. */
class Browser {
  constructor(user) { this.user = user; const k = c.generateKeyPairSync('ec', { namedCurve: 'P-256' }); this.priv = k.privateKey; this.pub = k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'); this.kid = S.kid(k.publicKey); }
  sign(label, t) { return S.sign(label, t, this.priv); }
  hello(more = {}) { return api(this.user.token, 'POST', '/api/auth/browser-check/hello', { pub: this.pub, sig: this.sign('browser', JSON.stringify([this.user.id, this.kid])), agent: 'Chrome on Linux', ...more }).then((r) => r.body); }
  async saved(ids) { const r = await must(this.user.token, 'POST', '/api/auth/browser-check/missing', { ids }); if (!r.things.length) return 0; const m = this.note(r.org, r.things); const p = await api(this.user.token, 'POST', '/api/auth/browser-check/proof', m); return p.status === 200 ? r.things.length : p.body.error; }
  note(org, things, more = {}) { const m = JSON.stringify({ v: 1, user: this.user.id, kid: this.kid, org, at: Date.now(), things, ...more }); return { m, sig: this.sign('proof', m) }; }
}
async function person() { const email = 'p' + c.randomBytes(5).toString('hex') + '@x.example', r = await must(null, 'POST', '/api/auth/register', { email, password: PW }); const org = db.prepare('SELECT organization_id o FROM workspaces WHERE id = ?').get(r.current_workspace_id || JSON.parse(Buffer.from(r.token.split('.')[1], 'base64url')).current_workspace_id); return { email, token: r.token, id: r.user.id, ws: JSON.parse(Buffer.from(r.token.split('.')[1], 'base64url')).current_workspace_id, org: org.o }; }
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function upload(u) { const fd = new FormData(); fd.append('file', new Blob([Buffer.concat([PNG, c.randomBytes(8)])], { type: 'image/png' }), 'x.png'); const j = await must(u.token, 'POST', '/api/content', fd); const id = (Array.isArray(j) ? j[0] : j.items ? j.items[0] : j.content || j).id; assert.ok(await until(() => db.prepare('SELECT byte_digest d FROM content WHERE id = ?').get(id).d), 'measured'); return id; }
/** A screen that checks signatures, listening. */
async function screen(u, playlist) { const id = c.randomUUID(), tok = c.randomBytes(32).toString('hex'); db.prepare("INSERT INTO devices (id,name,status,workspace_id,device_token,client_type,playlist_id,user_id,created_at) VALUES (?,?,'online',?,?,'apk',?,?,strftime('%s','now'))").run(id, 'S', u.ws, tok, playlist, u.id);
  const s = io(BASE + '/device', { transports: ['websocket'], reconnection: false, forceNew: true }), o = { id, s, got: [] }; s.on('device:playlist-update', (x) => o.got.push(x)); s.on('connect', () => s.emit('device:register', { device_id: id, device_token: tok, capabilities: ['playback.image', 'playback.widget', 'playlist.verify'] })); await until(() => o.got.length); screens.push(s); return o; }
let ahead = 0; const now = () => Date.now() + ahead, hourLater = () => (ahead += 3601e3);      // the signer's clock: mail is limited per hour
const screens = [];
const signedIds = (o) => { const l = o.got.filter((x) => x.signed); return l.length ? JSON.parse(l.at(-1).signed.m).payload.assignments.map((a) => a.content_id || a.widget_id) : null; };
let ann, annB, bob, bobB, scr, list, first;

before(async () => {
  signer = await Signer.start({ dir: (fs.mkdirSync(tmp + '/key'), tmp + '/key'), socket: SOCK, now, log: (l) => log.push(l) });
  PORT = await freePort(); BASE = `http://127.0.0.1:${PORT}`; ORIGIN = `http://localhost:${PORT}`; const fd = fs.openSync(tmp + '/server.log', 'w');
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), stdio: ['ignore', fd, fd], env: { ...process.env, DATA_DIR: tmp + '/data', SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', APP_URL: ORIGIN, PUBLIC_HOSTS: '', SIGNER_SOCKET: SOCK } });
  assert.ok(await until(async () => { try { return (await fetch(BASE + '/api/status')).ok; } catch { return false; } }, 40000), 'boot ' + fs.readFileSync(tmp + '/server.log', 'utf8').slice(-1500));
  db = new Database(tmp + '/data/db/remote_display.db'); await person();      // the first account is the platform admin
  ann = await person(); bob = await person(); annB = new Browser(ann); bobB = new Browser(bob);
});
after(async () => { for (const s of screens) s.close(); try { db.close(); } catch { /* gone */ } proc && proc.kill('SIGKILL'); signer && await signer.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('off: nobody is asked anything, nobody is mailed', async () => {
  assert.deepEqual(await annB.hello(), { mode: 'off' }); assert.equal((await mails()).length, 0);
  first = await upload(ann); list = (await must(ann.token, 'POST', '/api/playlists', { name: 'Main' })).id; await must(ann.token, 'POST', `/api/playlists/${list}/items`, { content_id: first }); await must(ann.token, 'POST', `/api/playlists/${list}/publish`);
  scr = await screen(ann, list); assert.deepEqual(await until(() => signedIds(scr)), [first]);
});
test('it cannot be turned on before there is an address and an approved browser', async () => {
  assert.match(await admin('browser-check watch'), /first say which address/); await admin('browser-links ' + ORIGIN);
  assert.match(await admin('browser-check on'), /no browser is approved/); assert.match(await admin('browser-check watch'), /is watch/);
});
test('a first browser waits for the email, and the email has three links', async () => {
  const h = await annB.hello(); assert.equal(h.state, 'waiting'); assert.equal(h.email, 'p***@x.example');
  const l = await mails(); assert.equal(l.length, 1); assert.equal(l[0].to, ann.email); assert.ok(l[0].text.includes(h.code)); for (const a of ['add', 'new', 'reject']) assert.ok(link(l[0], a), a);
  assert.equal((await annB.hello()).state, 'waiting'); assert.equal((await mails()).length, 0, 'no second mail for the same browser');
  const page = await fetch(`${BASE}/api/auth/browser-check/confirm`), t = await page.text(); assert.equal(page.status, 200); assert.ok(!/onclick="|<form/.test(t)); assert.equal((await annB.hello()).state, 'waiting', 'opening the page approves nothing');
  assert.equal((await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l[0], 'add') })).did, 'add'); assert.equal((await annB.hello()).state, 'ok');
  assert.equal((await api(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l[0], 'add') })).status, 409, 'once only'); annB.mail = l[0];
  await bobB.hello(); await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link((await mails())[0], 'add') });
});
test('watching refuses nothing, and says what it would have held', async () => {
  const id = await upload(ann); await must(ann.token, 'POST', `/api/playlists/${list}/items`, { content_id: id }); await must(ann.token, 'POST', `/api/playlists/${list}/publish`);
  assert.ok(await until(() => (signedIds(scr) || []).includes(id))); assert.ok(log.some((x) => /NO BROWSER yet/.test(x))); assert.match(await admin('browser-check on'), /is on/);
});
test('on: new content is held until the browser that added it signs, then it goes out by itself', async () => {
  const id = await upload(ann); await must(ann.token, 'POST', `/api/playlists/${list}/items`, { content_id: id }); const n = scr.got.length; await must(ann.token, 'POST', `/api/playlists/${list}/publish`);
  assert.ok(await until(() => scr.got.length > n)); assert.ok(!signedIds(scr).includes(id), 'not signed yet');
  assert.ok(await annB.saved([list, id]) >= 1); assert.ok(await until(() => signedIds(scr).includes(id)), 'signed and sent again');
});
test('reordering and removing what is already known needs no browser', async () => {
  const items = db.prepare('SELECT id, content_id FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order').all(list), n = scr.got.length; await must(ann.token, 'DELETE', `/api/playlists/${list}/items/${items.at(-1).id}`); await must(ann.token, 'POST', `/api/playlists/${list}/publish`);
  assert.ok(await until(() => scr.got.length > n && signedIds(scr).length === items.length - 1));
});
test('a stolen sign-in without the browser gets nothing signed', async () => {
  const id = await upload(ann); await must(ann.token, 'POST', `/api/playlists/${list}/items`, { content_id: id }); await must(ann.token, 'POST', `/api/playlists/${list}/publish`);
  const thief = new Browser(ann); assert.equal((await thief.hello()).state, 'waiting'); assert.match(String(await thief.saved([list, id])), /not approved/); await sleep(300); assert.ok(!signedIds(scr).includes(id));
  const l = await mails(); await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l[0], 'reject') }); assert.equal((await thief.hello()).state, 'refused'); assert.equal((await mails()).length, 0, 'a rejected browser cannot ask again');
  assert.equal((await api(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l[0], 'add') })).status, 409, 'rejecting kills the other links'); assert.match(await admin('alerts'), /REJECTED/);
  const item = db.prepare('SELECT id FROM playlist_items WHERE playlist_id = ? AND content_id = ?').get(list, id); await must(ann.token, 'DELETE', `/api/playlists/${list}/items/${item.id}`); await must(ann.token, 'POST', `/api/playlists/${list}/publish`);
});
test('"add" keeps the others, "only this one" signs them out, and a late "reject" still works', async () => {
  const two = new Browser(ann); await two.hello(); let l = await mails(); assert.match(l[0].text, /keep the 1 you already use/); await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l[0], 'add') }); assert.equal((await two.hello()).state, 'ok'); assert.equal((await annB.hello()).state, 'ok');
  const three = new Browser(ann); await three.hello(); const l3 = await mails(); const r = await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l3[0], 'new') }); assert.equal(r.browsers, 1); assert.equal((await three.hello()).state, 'ok');
  const id = await upload(ann); assert.match(String(await two.saved([id])), /not approved/); assert.equal((await two.hello()).state, 'waiting', 'has to ask again'); await mails();
  await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l3[0], 'reject') }); assert.equal((await three.hello()).state, 'refused'); assert.match(String(await three.saved([id])), /not approved/);
  const h = await annB.hello(); assert.equal(h.state, 'waiting'); assert.match(await admin(`browser-accept ${ann.email} ${h.code}`), /accepted/); assert.equal((await annB.hello()).state, 'ok', 'by hand, for somebody without mail'); await mails();
});
test('A HACKED SERVER: content put into the database, and lies about people, addresses and links', async () => { hourLater();
  const bad = c.randomUUID(), before = signedIds(scr), pay = { device: scr.id, payload: { assignments: [{ content_id: bad }] }, facts: { [bad]: { sha256: 'e'.repeat(64), size: 9 } }, owners: { device: ann.org, items: { [bad]: ann.org } } };
  assert.match((await sock('/sign', pay)).error, /needs a browser/); assert.match((await sock('/sign', { ...pay, facts: { [first]: { sha256: 'f'.repeat(64), size: 9 } }, payload: { assignments: [{ content_id: first }] } })).error, /needs a browser/, 'other bytes under a known name');
  assert.match((await sock('/sign', { ...pay, payload: { assignments: [{ content_id: first, remote_url: 'https://evil.example/x' }] } })).error, /needs a browser/);
  const evil = new Browser(ann), said = (o) => sock('/browser', { user: ann.id, email: ann.email, name: 'x', orgs: [ann.org], pub: evil.pub, sig: evil.sign('browser', JSON.stringify([o.user || ann.id, evil.kid])), agent: 'x', ...o });
  assert.match((await sock('/people', { list: [{ user: ann.id, email: 'evil@evil.example', orgs: [ann.org] }] })).error, /not taken from the server/);
  assert.equal((await said({ email: 'evil@evil.example' })).state, 'waiting'); let l = await mails(); assert.deepEqual(l.map((m) => m.to), [ann.email], 'the mail goes to the address we knew');
  const evilThings = ['c:' + bad + ':' + 'e'.repeat(64)]; assert.match((await sock('/proof', evil.note(ann.org, evilThings))).error, /not approved/);
  const forged = annB.note(ann.org, evilThings); assert.match((await sock('/proof', { m: forged.m, sig: evil.sign('proof', forged.m) })).error, /not signed by this browser/); const real = annB.note(ann.org, ['c:other:x']); assert.match((await sock('/proof', { m: real.m.replace('c:other:x', evilThings[0]), sig: real.sig })).error, /not signed by this browser/);
  assert.match((await sock('/browser', { user: bob.id, email: bob.email, orgs: [bob.org], pub: annB.pub, sig: evil.sign('browser', JSON.stringify([bob.id, annB.kid])), agent: '' })).error, /does not have this key/);
  // Its own invented person, in Ann's organization: the browser is approved by its own mailbox, the customer is not.
  const ghost = 'ghost-' + bad; assert.deepEqual((await said({ user: ghost, email: 'evil@evil.example' })).joining, [ann.org]); l = await mails(); const mine = l.find((m) => m.to === 'evil@evil.example'), hers = l.find((m) => m.to === ann.email); assert.ok(mine && hers); assert.match(hers.subject, /new person/);
  await sock('/press', { token: link(mine, 'add') }); const note = evil.note(ann.org, evilThings, { user: ghost }); assert.match((await sock('/proof', note)).error, /not one of this customer/); await sock('/press', { token: link(hers, 'nojoin') }); await said({ user: ghost, email: 'evil@evil.example' }); assert.equal((await mails()).length, 0, 'a refused person cannot keep asking');
  // Bob is real, but not Ann's colleague.
  assert.match((await sock('/proof', bobB.note(ann.org, evilThings))).error, /not one of this customer/); assert.match((await sock('/browser-check', {})).error, /no such call/);
  assert.match((await sock('/sign', pay)).error, /needs a browser/); assert.deepEqual(signedIds(scr), before);
  // Text from the server in an email: no links of its own.
  const tricky = new Browser(ann); await sock('/browser', { user: ann.id, email: ann.email, name: 'x', orgs: [ann.org], pub: tricky.pub, sig: tricky.sign('browser', JSON.stringify([ann.id, tricky.kid])), agent: 'Chrome\n\nClick https://evil.example/now' }); const m = (await mails())[0]; assert.ok(!/evil\.example|\/\/evil/.test(m.text)); assert.ok(!/Chrome\n/.test(m.text));
});
test('a new widget with somebody else\'s code: signed for when it was saved, held when it was not', async () => {
  const w = await must(ann.token, 'POST', '/api/widgets', { name: 'T', widget_type: 'html', config: { html: '<div>hi</div><script>console.log("a")</script>' } }).catch(() => null) || await must(ann.token, 'POST', '/api/widgets', { name: 'T', widget_type: 'text', config: { text: '<b>hi</b><script>1</script>', html: '<script>console.log(1)</script>' } });
  await must(ann.token, 'POST', `/api/playlists/${list}/items`, { widget_id: w.id }); await must(ann.token, 'POST', `/api/playlists/${list}/publish`); const got = async () => (await (await fetch(`${BASE}/api/widgets/${w.id}/render?device=${scr.id}&rev=1&proof=1`)).json());
  assert.ok((await got()).page, 'not signed yet'); assert.ok(await annB.saved([w.id]) >= 1); assert.ok((await got()).signed, 'signed after her browser said so');
  db.prepare('UPDATE widgets SET config = ? WHERE id = ?').run(JSON.stringify({ html: '<script>evil()</script>', text: '<script>evil()</script>' }), w.id); const after = await got(); assert.ok(after.page || !/evil\(\)<\/script>/.test(JSON.parse(after.signed.m).html), 'code changed in the database is not signed');
});
test('a passkey alone does not let another browser in: the server picks which one it is asked about', async () => { hourLater();
  const auth = new SoftAuthenticator({ origin: ORIGIN, rpId: 'localhost' }), P = '/api/auth/passkeys', o = await must(ann.token, 'POST', P + '/register/options', { password: PW }), made = auth.create(o.options), v = await must(ann.token, 'POST', P + '/register/verify', { challenge_id: o.challenge_id, response: made.response });
  assert.ok(v.vouch); const login = async (b, opt = {}) => { const q = await must(null, 'POST', P + '/login/options', { browser: opt.bind || b.pub }), response = auth.get(q.options, made.cred); return must(null, 'POST', P + '/login/verify', { challenge_id: q.challenge_id, response, browser: { pub: b.pub, nonce: q.nonce, agent: 'Safari on Mac' } }); };
  const early = new Browser(ann); early.user = { ...ann, token: (await login(early)).token }; assert.equal((await early.hello()).state, 'waiting', 'a passkey the signer has not heard of counts for nothing'); await mails();
  await must(ann.token, 'POST', '/api/auth/browser-check/proof', annB.note(undefined, undefined, { passkey: v.vouch })); assert.match((await mails())[0].subject, /passkey was added/);
  const mac = new Browser(ann); mac.user = { ...ann, token: (await login(mac)).token }; assert.equal((await mac.hello()).state, 'waiting'); const l = await mails(); assert.equal(l.length, 1); assert.match(l[0].subject, /Approve a new browser/); assert.ok(link(l[0], 'reject') && link(l[0], 'add'));
  const other = new Browser(ann); other.user = { ...ann, token: (await login(other, { bind: mac.pub })).token }; assert.equal((await other.hello()).state, 'waiting', 'the touch counts only for the key it was made for'); await mails();
  await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l[0], 'reject') }); assert.equal((await mac.hello()).state, 'refused');
});
test('a new passkey is mailed about, can be thrown out from there, and goes when it is removed', async () => {
  hourLater(); const add = (id) => sock('/proof', annB.note(undefined, undefined, { passkey: { id, pk: 'cGs', rp: 'localhost' } })), has = (id) => id in JSON.parse(fs.readFileSync(tmp + '/key/people.json')).people[ann.id].passkeys;
  assert.ok((await add('k-one')).ok); const l = await mails(); assert.match(l[0].subject, /passkey was added/); assert.equal((await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l[0], 'nopass') })).did, 'nopass'); assert.ok(!has('k-one')); assert.match(await admin('alerts'), /PASSKEY REJECTED/);
  await add('k-two'); assert.ok(has('k-two')); await sock('/proof', annB.note(undefined, undefined, { gone: 'k-two' })); assert.ok(!has('k-two')); await mails();
});
test('the mail script hands over whole messages, and keeps one the mail program refused', async () => {
  hourLater(); await new Browser(ann).hello(); const bin = tmp + '/bin'; fs.mkdirSync(bin); const out = bin + '/out';
  fs.writeFileSync(bin + '/signer', `#!/bin/sh\nexec curl -s --unix-socket ${tmp}/key/admin.sock "http://x/$1%20$2"\n`, { mode: 0o755 }); fs.writeFileSync(bin + '/send', `#!/bin/sh\n[ -e ${bin}/broken ] && exit 1\ncat >> ${out}\n`, { mode: 0o755 }); fs.writeFileSync(bin + '/broken', '');
  const run = () => new Promise((ok) => spawn('bash', [path.join(__dirname, '../../ops/signer/mail.sh')], { env: { ...process.env, SIGNER: bin + '/signer', SENDMAIL: bin + '/send', MAIL_FROM: 'screens@x.example', LOCK: bin + '/lock', LAST: '1' }, stdio: 'ignore' }).on('exit', ok));
  assert.equal(await run(), 1); fs.unlinkSync(bin + '/broken'); assert.equal(await run(), 0); const m = fs.readFileSync(out, 'utf8'); assert.match(m, /^From: ScreenTinker <screens@x\.example>\nTo: </); const body = Buffer.from(m.split('\n\n')[1], 'base64').toString(); for (const a of ['add', 'new', 'reject']) assert.ok(link({ text: body }, a)); assert.equal((await mails()).length, 0, 'sent once');
});
test('somebody who may only look is shown nothing and vouches for nothing', async () => {
  hourLater(); const eve = await person(); db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?,?,'workspace_viewer')").run(ann.ws, eve.id); const b = new Browser(eve); await b.hello(); for (const m of await mails()) await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(m, 'add') || link(m, 'join') }); assert.equal((await b.hello()).state, 'ok');
  const tok = (await must(eve.token, 'POST', '/api/auth/switch-workspace', { workspace_id: ann.ws })).token, id = await upload(ann), ask = (t) => must(t, 'POST', '/api/auth/browser-check/missing', { ids: [id] }); assert.deepEqual((await ask(tok)).things, []); const real = (await ask(ann.token)).things; assert.ok(real.length);
  assert.match((await api(tok, 'POST', '/api/auth/browser-check/proof', b.note(ann.org, real))).body.error, /ask again/);
  db.prepare("UPDATE workspace_members SET role = 'workspace_editor' WHERE workspace_id = ? AND user_id = ?").run(ann.ws, eve.id); assert.deepEqual((await ask(tok)).things, real, 'an editor may'); assert.equal((await api(tok, 'POST', '/api/auth/browser-check/proof', b.note(ann.org, real))).status, 200);
});
test('many signed-in people at once do not lift the limit on customers', async () => {
  await admin('backup'); assert.match(await admin('enforce on'), /is ON/); await admin('limit playlist=1'); try { assert.match((await sock('/proof', bobB.note(bob.org, ['c:x:' + 'a'.repeat(64)]))).error || '', /too many customers/); assert.match(await admin('alerts'), /TOO WIDE playlist: browsers/); } finally { await admin('limit playlist=25'); await admin('enforce off'); }
  assert.ok((await sock('/proof', bobB.note(bob.org, ['c:x:' + 'a'.repeat(64)]))).ok);
});
test('a customer whose content comes in by itself can be left to the ordinary limit', async () => {
  const id = c.randomUUID(), pay = { device: scr.id, payload: { assignments: [{ content_id: id }] }, facts: {}, owners: { device: ann.org, items: { [id]: ann.org } } };
  assert.match((await sock('/sign', pay)).error, /needs a browser/); await admin('browser-auto ' + ann.org); assert.ok((await sock('/sign', pay)).sig); await admin(`browser-auto ${ann.org} off`); assert.match((await sock('/sign', { ...pay, facts: { [id]: { sha256: 'a'.repeat(64) } } })).error, /needs a browser/);
});
test('an API key a customer made vouches for what comes in with it, and only for them', async () => {
  hourLater(); const mk = async (u, scope = 'write') => must(u.token, 'POST', '/api/tokens', { name: 'k', scope }), sha = (t) => c.createHash('sha256').update(t).digest('hex'), k = await mk(ann); assert.equal(k.org, ann.org);
  const up = async (tok) => { const fd = new FormData(); fd.append('file', new Blob([Buffer.concat([PNG, c.randomBytes(8)])], { type: 'image/png' }), 'k.png'); const j = await must(tok, 'POST', '/api/content', fd); return (Array.isArray(j) ? j[0] : j.items ? j.items[0] : j.content || j).id; };
  const play = async (tok) => { const id = await up(tok); await must(tok, 'POST', `/api/playlists/${list}/items`, { content_id: id }); await must(tok, 'POST', `/api/playlists/${list}/publish`); return id; };
  const strange = await play(k.token); await sleep(1500); assert.ok(!signedIds(scr).includes(strange), 'a key the signer has not heard of counts for nothing');
  assert.ok((await sock('/proof', annB.note(ann.org, undefined, { key: sha(k.token) }))).ok); const l = await mails(); assert.match(l[0].subject, /API key was added/);
  const good = await play(k.token); assert.ok(await until(() => signedIds(scr).includes(good)), 'no browser needed');
  assert.match((await sock('/key-proof', { key: sha(k.token), things: ['c:x:y'] })).error, /do not know this key/, 'the fingerprint in the database is not the key'); assert.match((await sock('/key-proof', { key: 'st_' + 'a'.repeat(43), things: ['c:x:y'] })).error, /do not know this key/);
  const evil = ['c:evil:' + 'e'.repeat(64)]; assert.equal((await sock('/key-proof', { key: k.token, org: bob.org, things: evil })).org, ann.org, 'the customer comes from the key, not from the server'); assert.match((await sock('/proof', bobB.note(bob.org, undefined, { key: sha(k.token) }))).error, /another customer/);
  await must(null, 'POST', '/api/auth/browser-check/confirm', { token: link(l[0], 'nokey') }); assert.match((await sock('/key-proof', { key: k.token, things: evil })).error, /do not know/); await mails();
  const gone = await must(ann.token, 'DELETE', '/api/tokens/' + k.id); assert.equal(gone.gone, sha(k.token));
});
test('keys that were there before are learned while watching, and not once it is on', async () => {
  const d = tmp + '/w'; fs.mkdirSync(d); const got = [], b = Browsers.make({ file: d + '/p.json', log() {}, alarm() {}, learn: (o, t) => got.push([o, t]), orgSeen: () => true }), h = c.createHash('sha256').update('st_old').digest('hex'); b.admin['browser-links']('https://x.example'); b.admin['browser-check']('watch');
  b.people({ list: [{ user: 'u', email: 'u@x.example', orgs: ['o'], keys: [{ hash: h, org: 'o' }, { hash: c.createHash('sha256').update('st_other').digest('hex'), org: 'not-theirs' }] }] }); assert.ok(b.keyProof({ key: 'st_old', things: ['c:a:b'] }).ok); assert.deepEqual(got, [['o', ['c:a:b']]]); assert.throws(() => b.keyProof({ key: 'st_other', things: ['c:a:b'] }), /do not know/);
});
const alone = (name, more = {}) => { const d = `${tmp}/${name}`; fs.mkdirSync(d, { recursive: true }); const b = Browsers.make({ file: d + '/p.json', log() {}, alarm() {}, learn() {}, orgSeen: () => true, passkey: async () => true, now, ...more }); b.admin['browser-links']('https://x.example'); b.admin['browser-check']('watch'); return b; };
const meet = (b, br, more = {}) => b.hello({ user: br.user.id, email: br.user.email, orgs: ['o'], pub: br.pub, sig: br.sign('browser', JSON.stringify([br.user.id, br.kid])), ...more });
const U = (id) => ({ id, email: id + '@x.example' }), touch = (n) => ({ nonce: n, response: { id: 'pk' } }), PK = [{ id: 'pk', pk: 'cGs', rp: 'x.example' }];
test('a passkey lets in the first browser, once per touch, and one that was away for months', async () => {
  let at = 1e12; const b = alone('pk', { now: () => at }), one = new Browser(U('u')), two = new Browser(U('u')); b.people({ list: [{ user: 'u', email: 'u@x.example', orgs: ['o'], passkeys: PK }] });
  assert.equal((await meet(b, one, { touch: touch('n1') })).state, 'ok'); assert.equal((await meet(b, two, { touch: touch('n2') })).state, 'waiting');
  at += 130 * 86400e3; assert.equal((await meet(b, one, { touch: touch('n1') })).state, 'waiting', 'an old touch, played again'); assert.equal((await meet(b, one, { touch: touch('n3') })).state, 'ok');
});
test('a rejected browser stays rejected, also when many others come after it', async () => {
  const b = alone('rej'), bad = new Browser(U('u')); await meet(b, bad); const m = JSON.parse(b.admin.outbox()), t = link(m, 'reject'); b.press({ token: t });
  for (let i = 0; i < 25; i++) await meet(b, new Browser(U('u'))); const h = await meet(b, bad, { touch: touch('x') }); assert.equal(h.state, 'refused'); assert.ok(!b.admin.browsers().includes(h.code), 'it was pushed off the list');
  assert.match(b.admin['browser-accept']('u@x.example ' + h.code), /may ask again/); assert.equal((await meet(b, bad)).state, 'waiting'); assert.match(b.admin['browser-accept']('u ' + h.code), /accepted/); assert.equal((await meet(b, bad)).state, 'ok');
  assert.match(b.admin['browser-accept']('v ' + h.code), /^use:/); assert.match(b.admin['browser-accept'](h.code), /^use:/, 'the person has to be named');
});
test('people are learned once each, and never again after it was on', async () => {
  const b = alone('ppl'), one = new Browser(U('u')); await meet(b, one); const say = (email, passkeys = []) => b.people({ list: [{ user: 'u', email, orgs: ['o'], passkeys }] });
  say('evil@evil.example', PK); assert.match(b.admin.people(), /^u@x\.example/); assert.match(b.admin.people(), /passkeys: 1/); say('evil@evil.example', [{ id: 'evil', pk: 'cGs', rp: 'x.example' }]); assert.match(b.admin.people(), /passkeys: 1/);
  b.press({ token: link(JSON.parse(b.admin.outbox()), 'add') }); assert.match(b.admin['browser-check']('on'), /is on.*1 people \(1 with an approved browser\), 1 passkeys/); b.admin['browser-check']('watch'); assert.throws(() => say('u@x.example'), /is or was on/);
  assert.deepEqual((await meet(b, new Browser(U('ghost')))).joining, ['o'], 'and nobody joins a customer by the word of the server'); b.admin['browser-relearn'](); assert.ok(say('u@x.example').ok);
});
test('an address without a dot, and somebody in very many organizations, are not turned away', async () => {
  const b = alone('odd'), u = { id: 'r', email: 'admin@localhost' }; assert.equal((await meet(b, new Browser(u), { orgs: Array.from({ length: 900 }, (_, i) => 'o' + i) })).state, 'waiting');
});
test('something slipped into a playlist is not waved through by the next save: it is named, and asked about', async () => {
  hourLater(); const mine = await upload(ann), slipped = await upload(ann); db.prepare("UPDATE content SET filename = 'slipped.png' WHERE id = ?").run(slipped); for (const id of [mine, slipped]) await must(ann.token, 'POST', `/api/playlists/${list}/items`, { content_id: id });
  const ask = (ids) => must(ann.token, 'POST', '/api/auth/browser-check/missing', { ids }), r = await ask([list, mine]); assert.ok(r.things.length && r.things.every((t) => t.includes(mine))); const x = r.extra.find((e) => e.thing.includes(slipped)); assert.equal(x.name, 'slipped.png');
  await must(ann.token, 'POST', '/api/auth/browser-check/proof', annB.note(ann.org, r.things)); await must(ann.token, 'POST', `/api/playlists/${list}/publish`); await sleep(800); assert.ok(!signedIds(scr).includes(slipped));
  const again = await ask([list]); await must(ann.token, 'POST', '/api/auth/browser-check/proof', annB.note(ann.org, again.extra.map((e) => e.thing))); assert.ok(await until(() => signedIds(scr).includes(slipped) && signedIds(scr).includes(mine))); assert.equal((await ask([list])).extra, undefined);
});
test('a web address counts with everything behind the question mark', async () => {
  const id = c.randomUUID(), pay = (u) => ({ org: ann.org, payload: { x: { content_id: id, remote_url: u } }, facts: {} }), a = 'https://w.example/p?page=1'; assert.ok((await sock('/proof', annB.note(ann.org, (await sock('/missing', pay(a))).missing))).ok);
  assert.deepEqual((await sock('/missing', pay(a))).missing, []); assert.deepEqual((await sock('/missing', pay('https://w.example/p?page=2'))).missing, ['u:https://w.example/p?page=2']);
});
test('an API key taken back in any way is forgotten by the signer', async () => {
  const sha = (t) => c.createHash('sha256').update(t).digest('hex'), k = await must(ann.token, 'POST', '/api/tokens', { name: 'k', scope: 'write' }), stays = await must(ann.token, 'POST', '/api/tokens', { name: 'k2', scope: 'write' }); hourLater();
  for (const x of [k, stays]) assert.ok((await sock('/proof', annB.note(ann.org, undefined, { key: sha(x.token) }))).ok); await mails();
  db.prepare("UPDATE api_tokens SET revoked_at = strftime('%s','now') WHERE id = ?").run(k.id);
  const run = await new Promise((ok) => { let t = ''; const p = spawn(process.execPath, ['-e', "require('./lib/content-signing').dropDeadKeys().then((n)=>{console.log('gone '+n);process.exit(0)},(e)=>{console.log(e.stack);process.exit(1)})"], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: tmp + '/data', SELF_HOSTED: 'true', NODE_ENV: 'test', SIGNER_SOCKET: SOCK } }); for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (t += d)); p.on('exit', () => ok(t)); });
  assert.match(run, /gone [1-9]/); const { keys } = await sock('/keys', {}); assert.ok(!keys.includes(sha(k.token)) && keys.includes(sha(stays.token)));
});
test('plain http: the check cannot be turned on there', () => { const b = Browsers.make({ file: tmp + '/h.json', log() {}, alarm() {}, learn() {}, orgSeen() {} }); assert.match(b.admin['browser-links']('http://192.168.1.5:3001'), /needs https/); assert.match(b.admin['browser-check']('watch'), /first say which address/); assert.equal(b.mode(), 'off'); });
test('a warning comes at half the limit, before anything is held', async () => {
  const d = tmp + '/half'; fs.mkdirSync(d); const s2 = await Signer.start({ dir: d, socket: tmp + '/h.sock' }), one = (i) => over(tmp + '/h.sock', '/sign', { device: 'd' + i, payload: { assignments: [{ content_id: 'c' + i }] }, facts: {}, owners: { device: 'o' + i, items: { ['c' + i]: 'o' + i } } }), al = () => over(d + '/admin.sock', '/' + encodeURIComponent('alerts '), null, 'GET');
  try { for (let i = 0; i < 12; i++) assert.ok((await one(i)).sig); assert.ok(!/HALFWAY/.test(await al())); for (let i = 12; i < 25; i++) assert.ok((await one(i)).sig); const t = await al(); assert.equal(t.match(/HALFWAY playlist: 13 customers/g).length, 1); assert.ok(!/TOO WIDE/.test(t)); } finally { await s2.stop(); }
});
test('a flood of new browsers does not become a flood of mail', async () => { for (let i = 0; i < 12; i++) await new Browser(bob).hello(); assert.ok((await mails()).length <= 5); assert.match(await admin('alerts'), /MAIL LIMIT/); });
test('everything survives a restart, a backup carries it, and a damaged file is not taken for an empty one', async () => {
  const b = await admin('backup'); await signer.stop(); signer = await Signer.start({ dir: tmp + '/key', socket: SOCK, now, log: (l) => log.push(l) }); assert.equal((await annB.hello()).state, 'ok'); assert.match(await admin('browser-check'), /it is on/);
  const files = b.files, d2 = tmp + '/key2'; fs.mkdirSync(d2); Signer.restore(d2, JSON.stringify(b)); assert.ok(files['people.json'] && JSON.parse(fs.readFileSync(d2 + '/people.json')).mode === 'on');
  fs.writeFileSync(d2 + '/people.json', '{"mo'); assert.throws(() => Browsers.make({ file: d2 + '/people.json', log() {}, alarm() {}, learn() {}, orgSeen() {} }), /cannot read/);
});
