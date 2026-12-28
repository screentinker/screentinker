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
const heard = new Map(), had = new Map(), hosts = new Map();
function heardFrom(deviceId, data, socket) {
  if (!process.env.SIGNER_SOCKET || !deviceId) return;
  const list = require('./player-capabilities').parseDeclared(data && (data.capabilities ?? (data.device_info && data.device_info.capabilities)));
  heard.set(deviceId, !!(list && list.includes('playlist.verify')));
  // The address this screen itself reached us at. It proved who it is on this line; anybody can put any address on a page request.
  const host = String((socket && socket.handshake && socket.handshake.headers && socket.handshake.headers.host) || '').toLowerCase();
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
  ask(body).then((signed) => ({ signed }), (e) => { complain(e, 'playlist'); return payload; }).then(done);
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
async function signPage(widget, query, html, csp) {
  const v = verifier(String(query.device || '')), self = v && hosts.get(v.row.id); if (!self) return null;
  await sendCodeList();
  const org = (ws) => { const r = ws && v.db.prepare('SELECT organization_id o FROM workspaces WHERE id = ?').get(ws); return (r && r.o) || ''; };
  try { return { signed: await ask(JSON.stringify({ device: v.row.id, widget: widget.id, rev: Number(query.rev) || 0, transparent: query.transparent === '1', html, csp, self, owner: { device: org(v.row.workspace_id), items: { [widget.id]: org(widget.workspace_id) } } }), '/page') }; }
  catch (e) { complain(e, `widget ${widget.id}`); return { page: { html, csp } }; }
}
module.exports = { signPage, heardFrom, sendPlaylist, sendCommand, sendSigned, confirmPin, ownersOf };
