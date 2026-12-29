'use strict';
/*
 * Signed playlists. OFF unless SIGNER_SOCKET is set.
 *
 * A player that declares playlist.verify gets ONE message: { signed: { m, sig, pub, cert } }, where `m` is the
 * exact signed text and holds the playlist itself. Every other player gets the same bytes, at the same moment,
 * as without signing. If the signer is slow or down, the plain playlist goes out: signing never loses one.
 */
const http = require('http');
const latest = new Map();   // device -> newest push still waiting for the signer
let turn = 0;

function ask(body, path = '/sign') {
  return new Promise((resolve, reject) => {
    const q = http.request({ socketPath: process.env.SIGNER_SOCKET, path, method: 'POST', timeout: 2000, agent: false }, (r) => {
      const parts = []; r.on('data', (d) => parts.push(d)); r.on('error', reject);
      r.on('end', () => { try { const o = JSON.parse(Buffer.concat(parts).toString()); if (o.error) reject(new Error(o.error)); else resolve(o); } catch (e) { reject(e); } });
    });
    q.on('timeout', () => q.destroy(new Error('signer timeout'))); q.on('error', reject); q.end(body);
  });
}
function idsIn(v, field, out = new Set(), depth = 0) {
  if (!v || typeof v !== 'object' || depth > 12) return out;
  if (!Array.isArray(v) && typeof v[field] === 'string') out.add(v[field]);
  for (const k of Object.keys(v)) idsIn(v[k], field, out, depth + 1);
  return out;
}
/** The CUSTOMER (organization) behind the screen and each item. Not the workspace: a corporate playlist
 *  legitimately crosses workspaces. '' = belongs to nobody (built-in or shared). The signer keeps the first answer. */
function ownersOf(db, device, payload) {
  const org = (ws) => { if (!ws) return ''; const r = db.prepare('SELECT organization_id o FROM workspaces WHERE id = ?').get(ws); return (r && r.o) || ''; };
  // security-ok(sql-dynamic): `table` is one of the two fixed words two lines down, never a value from outside
  const items = {}, look = (table, ids) => { const q = db.prepare(`SELECT workspace_id w FROM ${table} WHERE id = ?`); for (const id of ids) { const r = q.get(id); if (r) items[id] = org(r.w); } };
  look('content', idsIn(payload, 'content_id')); look('widgets', idsIn(payload, 'widget_id'));
  return { device: org(device.workspace_id), items };
}
let lastWarn = 0;
let downUntil = 0;
function complain(e, what) {
  if (/timeout/.test(e.message)) downUntil = Date.now() + 5000;       // hanging, not just gone: do not make every playlist wait for it
  if (Date.now() - lastWarn > 60e3 || /^refused/.test(e.message)) { lastWarn = Date.now(); console.warn(`[signing] ${what} not signed: ${e.message}`); }
}
/** What the build that is connected NOW said when it registered. The stored list can be a newer build's (a screen rolled back,
 *  or a reinstalled old app taking its screen back by fingerprint), and an old player cannot read a signed message. */
const heard = new Map(), had = new Map(), hosts = new Map(); let lookHost = '';
function heardFrom(deviceId, data, socket) {
  if (!process.env.SIGNER_SOCKET || !deviceId) return;
  const list = require('./player-capabilities').parseDeclared(data && (data.capabilities ?? (data.device_info && data.device_info.capabilities)));
  heard.set(deviceId, !!(list && list.includes('playlist.verify')));
  // The address this screen itself reached us at. It proved who it is on this line; anybody can put any address on a page request.
  const host = String((socket && socket.handshake && socket.handshake.headers && socket.handshake.headers.host) || '').toLowerCase();
  if (host && list && list.includes('playlist.verify')) lookHost = home() || lookHost || host;
  if (host) hosts.set(deviceId, host); else hosts.delete(deviceId);
  // A screen that was given a new id since it last got something signed says which one it had: the signer decides.
  const was = data && typeof data.verified_id === 'string' && data.verified_id.length <= 64 ? data.verified_id : '';
  if (was && was !== deviceId) had.set(deviceId, was); else had.delete(deviceId);
}
function verifier(deviceId) {
  if (!process.env.SIGNER_SOCKET || !deviceId || Date.now() < downUntil || heard.get(deviceId) !== true) return null;
  const { db } = require('../db/database');
  const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId);
  return row && require('./player-capabilities').supports(row, 'playlist.verify') ? { db, row } : null;
}
/** Calls `send(message)` exactly once, right now unless this player checks signatures; not at all when a newer
 *  playlist for the same screen has overtaken this one. */
function sendPlaylist(deviceId, payload, send) {
  let v = null; const mine = ++turn;
  if (process.env.SIGNER_SOCKET) latest.set(deviceId, mine);
  try { v = payload && verifier(deviceId); } catch (e) { complain(e, 'playlist'); }
  const done = (msg) => { if (latest.get(deviceId) !== mine) return; latest.delete(deviceId); send(msg); };
  if (!v) { latest.delete(deviceId); return send(payload); }
  let body; try {
    const facts = {};
    try { for (const [id, f] of require('./site-cache/origin').digestsFor(v.db, idsIn(payload, 'content_id'))) facts[id] = { sha256: f.sha256, size: f.size }; } catch (_) { /* noted as no-fingerprint */ }
    body = JSON.stringify({ device: deviceId, tenant: v.row.workspace_id || '', payload, facts, owners: ownersOf(v.db, v.row, payload), was: had.get(deviceId) });
  } catch (e) { complain(e, 'playlist'); return done(payload); }
  ask(body).then((signed) => ({ signed }), (e) => { noteHeld(e, deviceId); complain(e, 'playlist'); return payload; }).then(done);
}
/** Moving a screen to another server: `send(extra)` once, `extra` = { signed } when this player checks it. */
function sendCommand(deviceId, type, payload, send) {
  if (type !== 'set_server_url') return sendSigned(deviceId, 'device:command', { type, payload }, (b) => send(b.signed ? { signed: b.signed } : {}));
  let v = null; try { v = payload && verifier(deviceId); } catch (e) { complain(e, 'move'); }
  if (!v) return send({});
  ask(JSON.stringify({ device: deviceId, payload }), '/move').then((signed) => ({ signed }), (e) => { complain(e, `move of ${deviceId}`); return {}; }).then(send);
}
/** Whatever else puts something on a screen or reaches through it. `send(body)` once, in the order asked for, with `signed` added
 *  for a player that checks it. Not signed (signer down, or it refused) goes out plain: the player decides. */
const SIGNED = new Set(['device:pip-show', 'device:screenshare-start', 'device:talk-start', 'device:remote-start', 'device:remote-touch', 'device:remote-key', 'device:live-publish', 'device:command',
  'device:wifi-networks', 'device:trigger-wire', 'device:settings-pin', 'device:content-delete', 'device:screenshare-code']);
const tail = new Map();
function sendSigned(deviceId, event, body, send) {
  let v = null; try { v = body && SIGNED.has(event) && verifier(deviceId); } catch (e) { complain(e, event); }
  const before = tail.get(deviceId);
  if (!v && !before) return send(body);
  const mine = Promise.resolve(before).then(() => (v ? ask(JSON.stringify({ device: deviceId, event, payload: body }), '/command').then((signed) => ({ ...body, signed }), (e) => { complain(e, `${event} for ${deviceId}`); return body; }) : body))
    .then(send).catch((e) => console.warn('[signing] ' + event + ': ' + e.message)).then(() => { if (tail.get(deviceId) === mine) tail.delete(deviceId); });
  tail.set(deviceId, mine);
}
/** After device:paired. A screen that blocks ignores the PIN in that message (it is not signed), so one changed while the screen was
 *  off reaches it here. Only for a screen that checks, and only when it was signed: everyone else gets nothing new. */
function confirmPin(deviceId, pin, send) {
  let v = null; try { v = pin && verifier(deviceId); } catch (e) { complain(e, 'pin'); }
  if (v) sendSigned(deviceId, 'device:settings-pin', { settings_pin: String(pin) }, (p) => { if (p.signed) send(p); });
}
/** Our own widget code, listed and signed offline with the release key: handed to the signer once per start of either side. */
let codeSent = 0;
async function sendCodeList() {
  if (Date.now() - codeSent < 60e3) return; codeSent = Date.now();
  try { await ask(require('fs').readFileSync(require('path').join(__dirname, '..', 'widget-code.json'), 'utf8'), '/code'); } catch (e) { complain(e, 'widget code list'); }
}
/** A widget page with its proof in the same message: { signed } or, when the signer is down or refuses, { page }. The player
 *  decides. Null = this caller gets the page as always (no signer, or a screen that does not check). */
/** The address in this server's own settings, where there is one. Not what somebody wrote on a request. */
const home = () => { try { return new URL(process.env.APP_URL).host.toLowerCase(); } catch { return ''; } };
async function signPage(widget, query, html, csp) {
  const v = verifier(String(query.device || '')), self = v && hosts.get(v.row.id); if (!self) return null;
  await sendCodeList();
  const org = (ws) => { const r = ws && v.db.prepare('SELECT organization_id o FROM workspaces WHERE id = ?').get(ws); return (r && r.o) || ''; };
  try { return { signed: await ask(JSON.stringify({ device: v.row.id, widget: widget.id, rev: Number(query.rev) || 0, transparent: query.transparent === '1', html, csp, self, home: home(), owner: { device: org(v.row.workspace_id), items: { [widget.id]: org(widget.workspace_id) } } }), '/page') }; }
  catch (e) { noteHeld(e, v.row.id); complain(e, `widget ${widget.id}`); return { page: { html, csp } }; }
}
module.exports = { signPage, heardFrom, sendPlaylist, sendCommand, sendSigned, confirmPin, ownersOf };

/* ---- THE BROWSER CHECK: this side only carries messages and says which things belong to what somebody touched. ---- */
/** API keys that no longer work here, whichever way they were taken back: the signer forgets them. Asked every ten minutes. */
async function dropDeadKeys() {
  const { db } = require('../db/database'), { keys } = await ask('{}', '/keys'), q = db.prepare('SELECT t.revoked_at r, u.disabled_at d FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?');
  const gone = keys.filter((h) => { const t = q.get(h); return !t || t.r || t.d; }); return gone.length ? (await ask(JSON.stringify({ gone }), '/keys-gone')).gone : 0;
}
let keyTimer = null;
function watchKeys() { if (!keyTimer) { keyTimer = setInterval(() => dropDeadKeys().catch((e) => complain(e, 'old API keys')), 600e3); keyTimer.unref(); } }
/** Every customer this person works for. */
function orgsOf(userId) {
  const { db } = require('../db/database');
  return db.prepare(`SELECT organization_id o FROM organization_members WHERE user_id = ? UNION
    SELECT w.organization_id FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ?`).all(userId, userId).map((r) => r.o).filter(Boolean);
}
let toldPeople = false;
/** While the signer is still learning it may be told who everybody is; once the check is on it refuses, and that is fine. */
async function tellPeople() {
  if (toldPeople) return; toldPeople = true;
  const { db } = require('../db/database'), keys = new Map();
  for (const k of db.prepare('SELECT user_id u, credential_id id, public_key pk, rp_id rp FROM webauthn_credentials').all()) { if (!keys.has(k.u)) keys.set(k.u, []); keys.get(k.u).push({ id: k.id, pk: k.pk, rp: k.rp }); }
  const api = new Map(); for (const k of db.prepare("SELECT t.user_id u, t.token_hash hash, w.organization_id org FROM api_tokens t JOIN workspaces w ON w.id = t.workspace_id WHERE t.revoked_at IS NULL AND t.scope IN ('write','full','agency')").all()) { if (!api.has(k.u)) api.set(k.u, []); api.get(k.u).push({ hash: k.hash, org: k.org }); }
  const list = db.prepare('SELECT id, email, name FROM users').all().map((u) => ({ keys: api.get(u.id) || [], user: u.id, email: u.email, name: u.name || '', orgs: orgsOf(u.id), passkeys: keys.get(u.id) || [] }));
  try { for (let i = 0; i < list.length; i += 500) await ask(JSON.stringify({ list: list.slice(i, i + 500) }), '/people'); }
  catch (e) { if (!/^refused/.test(e.message)) { toldPeople = false; throw e; } }
}
async function browserHello(user, said, touch) {
  const row = require('../db/database').db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(user.id); if (!row) throw new Error('bad request');
  const hello = () => ask(JSON.stringify({ ...said, user: row.id, email: row.email, name: row.name || '', orgs: orgsOf(row.id), ...(touch ? { touch } : {}) }), '/browser');
  let r = await hello(); if (r.mode !== 'off') watchKeys(); if (r.mode === 'watch' && !toldPeople) { await tellPeople(); r = await hello(); }
  return r;
}
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/**
 * May this person change this row? Whoever may only look, or is limited to other folders and playlists (docs/scoped-roles.md), is told
 * nothing about it and cannot vouch for it. Widgets and screens are closed to limited people everywhere, so here too.
 */
function editor(req) {
  const { db } = require('../db/database'), T = require('./tenancy'), R = require('./resource-scope'), roles = new Map();
  const at = (ws) => { if (!roles.has(ws)) { const w = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(ws), x = w && T.accessContext(req.user.id, req.user.role, w); roles.set(ws, x && x.workspaceRole !== 'workspace_viewer' ? { scope: R.scopeFor(db, req, ws) } : null); } return roles.get(ws); };
  return (kind, row) => { const a = row.workspace_id && at(row.workspace_id); return !!a && (!a.scope || (kind === 'content' ? R.contentInScope(a.scope, row) : kind === 'playlist' && R.playlistInScope(a.scope, row))); };
}
/** Everything of this customer that hangs on the ids somebody touched: a playlist's items, a widget's pictures, a screen's playlist. */
function reach(db, org, ids, may) {
  const seen = new Set(), content = new Map(), widgets = new Map(), todo = [...ids], mine = (kind, row) => may(kind, row) && (db.prepare('SELECT organization_id o FROM workspaces WHERE id = ?').get(row.workspace_id) || {}).o === org;
  while (todo.length && seen.size < 3000) {
    const id = todo.pop(); if (seen.has(id)) continue; seen.add(id);
    const c = db.prepare('SELECT * FROM content WHERE id = ?').get(id); if (c) { if (mine('content', c)) content.set(id, c); continue; }
    const w = db.prepare('SELECT * FROM widgets WHERE id = ?').get(id); if (w) { if (mine('widget', w)) { widgets.set(id, w); todo.push(...(String(w.config || '').match(UUID) || [])); } continue; }
    const p = db.prepare('SELECT * FROM playlists WHERE id = ?').get(id); if (p) { if (mine('playlist', p)) for (const i of db.prepare('SELECT content_id a, widget_id b, child_playlist_id c FROM playlist_items WHERE playlist_id = ?').all(id)) todo.push(...[i.a, i.b, i.c].filter(Boolean)); continue; }
    const d = db.prepare('SELECT playlist_id p, workspace_id FROM devices WHERE id = ?').get(id); if (d && d.p && mine('device', d)) todo.push(d.p);
  }
  return { content, widgets, seen };
}
const LOOK = require('crypto').randomBytes(24).toString('hex');      // only this process knows it: a page asked for with it is looked at, never signed
/** The page of a widget as a screen would get it, handed to the signer to be looked at. */
async function lookAt(w, org, bundle) {
  // security-ok(ssrf-outbound): always this server itself on 127.0.0.1; only the encoded widget id and its revision vary
  const rev = encodeURIComponent(w.updated_at || 0), r = await fetch(`http://127.0.0.1:${require('../config').port}/api/${bundle ? 'content' : 'widgets'}/${encodeURIComponent(w.id)}/${bundle ? 'bundle' : 'render'}?rev=${rev}`, { headers: { 'x-st-look': LOOK, ...(lookHost ? { 'x-st-look-host': lookHost } : {}) }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null; const o = await r.json(); return (await ask(JSON.stringify({ org, widget: w.id, html: o.html, self: o.self, home: home() }), '/look')).thing;
}
/** What is new, in two parts: `things` this person put there just now, and `extra`: what else is new in the same playlist, widget or
 *  screen. Nobody signs for `extra` without seeing it, or one save would wave through whatever was slipped in before. */
async function missingFor(org, ids, req, remember = true) {
  const { db } = require('../db/database'), { content, widgets, seen } = reach(db, org, ids, editor(req)), facts = {}, waiting = [];
  for (const [id, f] of require('./site-cache/origin').digestsFor(db, content.keys())) facts[id] = { sha256: f.sha256, size: f.size };
  for (const [id, c] of content) if (!c.remote_url && !facts[id]) { waiting.push(id); content.delete(id); }      // still being converted or measured
  const payload = { items: [...[...content.values()].map((c) => ({ content_id: c.id, ...(c.remote_url ? { remote_url: c.remote_url } : {}) })), ...[...widgets.keys()].map((id) => ({ widget_id: id }))] };
  const r = await ask(JSON.stringify({ org, payload, facts }), '/missing'), things = new Set(r.missing), direct = new Set(ids.map((x) => x.toLowerCase())), extra = [];
  const urls = new Map([...content.values()].filter((c) => c.remote_url).map((c) => [c.remote_url, c.id])), about = (t) => { const id = /^[cwp]:([^:]+)/.exec(t); return id ? id[1] : urls.get(t.slice(2)) || ''; };
  for (const h of r.held) if (seen.has(about(h))) things.add(h);
  await sendCodeList();
  const { BUNDLE_MIME } = require('./html-bundle'), bundles = [...content.values()].filter((c) => c.mime_type === BUNDLE_MIME);
  for (const [w, bundle] of [...[...widgets.values()].map((x) => [x, false]), ...bundles.map((x) => [x, true])].slice(0, 40)) try { const t = await lookAt(w, org, bundle); if (t) things.add(t); } catch (e) { complain(e, `look at ${bundle ? 'bundle' : 'widget'} ${w.id}`); }
  const list = [...things].slice(0, 2000), named = (id) => String((content.get(id) || {}).filename || (widgets.get(id) || {}).name || '').slice(0, 80);
  if (remember) for (const t of list) if (!direct.has(about(t))) extra.push({ thing: t, name: named(about(t)) });
  if (remember) shown.delete(req.user.id); if (remember && list.length) shown.set(req.user.id, { org, list: new Set(list), at: Date.now() }); while (shown.size > 2000) shown.delete(shown.keys().next().value);
  const asks = new Set(extra.map((x) => x.thing));
  return { mode: r.mode, things: list.filter((t) => !asks.has(t)), ...(extra.length ? { extra } : {}), later: waiting.length > 0 };
}
/** What each person was last shown. A signature for anything else is not passed on: nobody vouches for what they may not change. */
const shown = new Map(), wasShown = (user, org, list) => { const s = shown.get(user); return !!s && s.org === org && Date.now() - s.at < 600e3 && Array.isArray(list) && list.every((x) => s.list.has(x)); };
const browserProof = (m, sig) => ask(JSON.stringify({ m, sig }), '/proof'), browserPress = (token) => ask(JSON.stringify({ token }), '/press');
/** Screens whose playlist or page was held for want of a browser: once somebody has signed, they are sent it again. */
const heldFor = new Map();
function noteHeld(e, deviceId) { if (!/needs a browser/.test(e.message)) return; heldFor.set(deviceId, Date.now()); while (heldFor.size > 20000) heldFor.delete(heldFor.keys().next().value); }
function retryHeld(io, org) {
  if (!io || !heldFor.size) return 0; const { db } = require('../db/database'), q = db.prepare('SELECT w.organization_id o FROM devices d JOIN workspaces w ON w.id = d.workspace_id WHERE d.id = ?'); let n = 0;
  for (const id of [...heldFor.keys()]) if ((q.get(id) || {}).o === org) { heldFor.delete(id); n++; try { require('./command-queue').queueOrEmitPlaylistUpdate(io.of('/device'), id, require('../ws/deviceSocket').buildPlaylistPayload); } catch (e) { complain(e, 'playlist'); } }
  return n;
}
/*
 * CONTENT THAT COMES IN WITH A CUSTOMER'S API KEY. Nobody's browser is there, but the key is: it was made by the customer and the signer
 * knows its fingerprint, so handing it over with the list of new things is proof enough, for that one customer.
 * Called for every request with a key; collects what a burst of them touched, and looks again while a video is still being converted.
 */
const KEYS = new Map();
function keyUsed(req, res, raw) {
  if (!process.env.SIGNER_SOCKET || /^(GET|HEAD|OPTIONS)$/.test(req.method)) return;
  const url = req.originalUrl, json = res.json; let out = null; res.json = function (body) { out = body; return json.call(this, body); };
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode > 299) return; let k = KEYS.get(raw); if (!k) { if (KEYS.size >= 500) return; KEYS.set(raw, k = { ids: new Set(), tries: 0, timer: null }); }
    let text = url; for (const x of [req.body, out]) try { if (x) text += ' ' + JSON.stringify(x).slice(0, 2e6); } catch { /* not plain data */ }
    for (const id of text.match(UUID) || []) if (k.ids.size < 3000) k.ids.add(id.toLowerCase());
    k.tries = 0; k.org = (require('../db/database').db.prepare('SELECT organization_id o FROM workspaces WHERE id = ?').get(req.jwtWorkspaceId) || {}).o; k.req = { user: req.user, viaToken: true, apiToken: req.apiToken }; k.io = req.app.get('io');
    clearTimeout(k.timer); k.timer = setTimeout(keyRun, 300, raw, k); k.timer.unref();
  });
}
async function keyRun(raw, k) {
  if (!k.org || !k.ids.size) return KEYS.delete(raw);
  const again = (ms) => { if (KEYS.get(raw) === k && k.tries++ < 60) { clearTimeout(k.timer); k.timer = setTimeout(keyRun, ms, raw, k); k.timer.unref(); } else KEYS.delete(raw); };
  if (k.busy) return again(300); k.busy = true; const ids = [...k.ids];
  try { let later = false;
    for (let i = 0; i < ids.length; i += 500) { const r = await missingFor(k.org, ids.slice(i, i + 500), k.req, false); later = later || r.later; if (r.things.length) await ask(JSON.stringify({ key: raw, things: r.things }), '/key-proof'); }
    retryHeld(k.io, k.org); if (later) again(5000); else if (k.ids.size === ids.length) KEYS.delete(raw); else again(300);
  } catch (e) { if (/^(refused|bad request)/.test(e.message)) { KEYS.delete(raw); if (!/^bad request/.test(e.message)) complain(e, 'API key'); } else again(10000); }
  finally { k.busy = false; }
}
Object.assign(module.exports, { keyUsed, orgsOf, browserHello, missingFor, wasShown, browserProof, browserPress, retryHeld, LOOK, dropDeadKeys });
