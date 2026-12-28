/*
 * The browser check (signer/browsers.js, ops/signer/README.md). Only where the server has a signer with the check turned on; everywhere
 * else this asks once per sign-in, hears "off" and does nothing more.
 *
 * This browser makes a key that cannot be copied out of it (not even by this script). After something was saved, the server is asked
 * which of the things that save touched are new to the signer, and this browser signs for them. Nobody has to click anything.
 *
 * ⚠️ It asks only right after THIS page saved something, but it is the server that answers which things belong to it, and the server
 * also delivers this script. So this stops content slipped into the database or sent with a stolen sign-in, at any time nobody is
 * working here. It does not stop a hacked server while somebody with an approved browser is saving.
 */
import { t } from '../i18n.js';

const API = '/api/auth/browser-check', KEEP = 10 * 60e3;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const b64 = (buf) => { let s = ''; for (const x of new Uint8Array(buf)) s += String.fromCharCode(x); return btoa(s); };

/** This browser's key pair, made on first use. IndexedDB can hold a key that scripts may use but never read. null = not possible here. */
let pair = null;
function store(mode, work) {
  return new Promise((ok, no) => {
    const o = indexedDB.open('st-browser-key', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('k'); o.onerror = () => no(o.error); o.onblocked = () => no(new Error('blocked'));
    o.onsuccess = () => { const tx = o.result.transaction('k', mode), r = work(tx.objectStore('k')); tx.oncomplete = () => { o.result.close(); ok(r.result); }; tx.onerror = tx.onabort = () => { o.result.close(); no(tx.error); }; };
  });
}
export function browserKey() {
  if (!pair) pair = (async () => {
    if (!globalThis.crypto || !crypto.subtle || !globalThis.indexedDB) return null;      // http on a LAN address: no WebCrypto there
    let k = await store('readonly', (s) => s.get('key'));
    if (!k) { const made = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
      // Two tabs can get here at once: the first one's key stays.
      try { await store('readwrite', (s) => s.add(made, 'key')); } catch { /* the other tab was first */ } k = await store('readonly', (s) => s.get('key')); }
    const spki = await crypto.subtle.exportKey('spki', k.publicKey), kid = [...new Uint8Array(await crypto.subtle.digest('SHA-256', spki))].slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('');
    return { key: k.privateKey, pub: b64(spki), kid };
  })().catch(() => { pair = null; return null; });
  return pair;
}
async function signed(label, text) { const k = await browserKey(); return b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.key, new TextEncoder().encode(label + text))); }
function agent() {
  const u = navigator.userAgent || '', b = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Browser';
  const o = /iPhone|iPad/.test(u) ? 'iPhone or iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac OS X/.test(u) ? 'Mac' : /CrOS/.test(u) ? 'Chromebook' : /Linux/.test(u) ? 'Linux' : '';
  return o ? `${b} on ${o}` : b;
}
/** For the passkey sign-in: the public key goes into the challenge... */
export async function passkeyBind() { const k = await browserKey(); return k ? k.pub : null; }
/** ...and this goes along with the answer. The account is not known before the sign-in, so the key itself is signed for nobody here. */
export async function passkeyProof(nonce) { const k = nonce && await browserKey(); return k ? { pub: k.pub, nonce, agent: agent() } : null; }

const realFetch = typeof window !== 'undefined' && window.fetch ? window.fetch.bind(window) : null;
const token = () => localStorage.getItem('token');
const me = () => { try { return JSON.parse(atob(token().split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).id || null; } catch { return null; } };
async function call(path, body) {
  const r = await realFetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'failed'), { status: r.status }); return j;
}

let who = null, state = null, watching = false, poll = 0, extra = null;
/** New things in what was saved that this page did not put there: signed for only after the person has seen their names. */
async function allowExtra() { const x = extra; extra = null; banner(); try { const k = await browserKey(), m = JSON.stringify({ v: 1, user: who, kid: k.kid, org: x.org, at: Date.now(), things: x.list.map((i) => i.thing) }); await call('/proof', { m, sig: await signed('st-browser-proof/1\n', m) }); } catch { extra = x; banner(); soon(400); } }
const touched = new Map();                                                         // id -> when this page saved it
/** What the person sent, and what the server says it MADE for that. Not everything an answer mentions: the list of a playlist also holds
 *  what somebody else, or nobody, put there. That is shown first (extra, below). */
function made(url, answer) {
  let o; try { o = JSON.parse(answer); } catch { return ''; } const out = [], deep = /^\/api\/playlists\b/.test(url) ? 0 : 2;
  (function walk(v, d) { if (!v || typeof v !== 'object') return; if (typeof v.id === 'string') out.push(v.id); if (d < deep) for (const x of Object.values(v)) walk(x, d + 1); })(o, 0); return out.join(' ');
}
function touch(...texts) { const now = Date.now(); for (const s of texts) if (typeof s === 'string') for (const id of s.slice(0, 2e6).match(UUID) || []) touched.set(id.toLowerCase(), now); for (const [id, at] of touched) if (now - at > KEEP) touched.delete(id); if (touched.size) soon(400); }
let timer = 0, tries = 0, busy = false;
function soon(ms) { clearTimeout(timer); timer = setTimeout(sync, ms); if (ms <= 400) tries = 0; }
async function sync() {
  if (busy) return soon(500); if (!token() || me() !== who || !state || state.state !== 'ok' || !touched.size) return; busy = true;
  try { const ids = [...touched.keys()].slice(-500), k = await browserKey(), r = await call('/missing', { ids });
    if (r.things && r.things.length) { const m = JSON.stringify({ v: 1, user: who, kid: k.kid, org: r.org, at: Date.now(), things: r.things }); await call('/proof', { m, sig: await signed('st-browser-proof/1\n', m) }); }
    if (r.mode && state) state.mode = r.mode;      // it may have been turned on since this page was opened
    const l = state.mode === 'on' && Array.isArray(r.extra) ? r.extra : []; if (l.length || extra) { extra = l.length ? { org: r.org, list: l } : null; banner(); }
    // A video still being converted has no fingerprint yet; a screen may ask for a page a moment later. Look again a few times.
    if (tries < (r.later ? 40 : 3)) { tries++; soon(r.later ? 5000 : 2000 * tries); }
  } catch (e) { if (tries < 5) { tries++; soon(5000 * tries); } else if (e.status === 409) start(true); }
  finally { busy = false; }
}
/** Every save goes through fetch or XMLHttpRequest, whichever part of the dashboard does it: watched here, in one place. */
const counts = (method, url) => { try { const u = new URL(url, location.href); return u.origin === location.origin && u.pathname.startsWith('/api/') && !u.pathname.startsWith('/api/auth/') && !/^(GET|HEAD|OPTIONS)$/i.test(method || 'GET') ? u.pathname + u.search : null; } catch { return null; } };
function watch() {
  if (watching) return; watching = true;
  window.fetch = async (input, init) => { const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url, hit = counts((init && init.method) || input.method, url), res = await realFetch(input, init);
    if (hit && res.ok) { const body = init && init.body; const c = /json/.test(res.headers.get('content-type') || '') ? res.clone().text().catch(() => '') : Promise.resolve(''); c.then((x) => touch(hit, typeof body === 'string' ? body : '', made(hit, x))); } return res; };
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) { this.__stHit = counts(method, url); return open.call(this, method, url, ...rest); };
  XMLHttpRequest.prototype.send = function (body) { if (this.__stHit) this.addEventListener('load', () => { if (this.status >= 200 && this.status < 300) { let x = ''; try { x = this.responseText; } catch { /* not text */ } touch(this.__stHit, typeof body === 'string' ? body : '', made(this.__stHit, x)); } }); return send.call(this, body); };
}

function banner() {
  let bar = document.getElementById('browserKeyBanner'); const s = state, app = document.getElementById('app');
  const show = s && s.mode !== 'off' && (s.state !== 'ok' || (s.joining && s.joining.length) || extra);
  if (!show || !app || !app.parentNode) { if (bar) bar.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'browserKeyBanner'; bar.className = 'readonly-banner'; bar.setAttribute('role', 'status'); app.parentNode.insertBefore(bar, app); }
  const names = extra ? [...new Set(extra.list.map((x) => x.name).filter(Boolean))] : [];
  const text = s.state === 'failed' ? t('browser_key.failed', { error: s.error }) : s.state === 'nokey' ? t('browser_key.nokey') : s.state === 'refused' ? t('browser_key.refused') : s.state === 'waiting' ? t('browser_key.waiting', { email: s.email, code: s.code }) : s.joining && s.joining.length ? t('browser_key.joining') : t('browser_key.extra', { n: extra.list.length, names: names.slice(0, 5).join(', ') + (names.length > 5 ? ', …' : '') });
  bar.textContent = text;
  if (s.state === 'waiting') { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.style.marginInlineStart = '12px'; b.textContent = t('browser_key.again'); b.addEventListener('click', () => { b.disabled = true; start(true, true); }); bar.append(b); }
  else if (s.state === 'ok' && extra && !(s.joining && s.joining.length)) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.style.marginInlineStart = '12px'; b.textContent = t('browser_key.allow'); b.addEventListener('click', allowExtra); bar.append(b); }
}
/** Introduce this browser. While it waits for the email it asks again now and then, so the banner goes by itself. */
async function start(force = false, again = false) {
  const id = token() && me(); if (!id) { who = null; state = null; extra = null; banner(); return; } if (id !== who) extra = null; if (id === who && state && !force) return banner(); who = id; clearTimeout(poll);
  try { const k = await browserKey();
    // Plain http: this browser can make no key. Only worth a word where new content is really held, not while the signer just watches.
    if (!k) { const r = await call('/hello', {}).catch(() => ({ mode: 'off' })); state = r.mode === 'on' ? { mode: 'on', state: 'nokey' } : { mode: 'off' }; return banner(); }
    const was = state && state.state; state = await call('/hello', { pub: k.pub, sig: await signed('st-browser/1\n', JSON.stringify([id, k.kid])), agent: agent(), again });
    if (state.mode !== 'off') { watch(); sendKeys().catch(() => {}); if (state.state === 'ok' && was && was !== 'ok') soon(100); if (state.state === 'waiting' || (state.joining || []).length) poll = setTimeout(() => start(true), 10000); }
  } catch (e) { poll = setTimeout(() => start(true), 60000);                         // the signer is away: say nothing, try later
    // It answered and said no: then nothing new gets out from here, and that has to be seen.
    if (e.status === 409) { const r = await call('/hello', {}).catch(() => ({ mode: 'off' })); state = r.mode === 'on' ? { mode: 'on', state: 'failed', error: e.message } : { mode: 'off' }; } }
  banner();
}
export function installBrowserKey() { if (!realFetch) return; start(); window.addEventListener('hashchange', () => start());
  window.addEventListener('st:api-key', (e) => { const r = e.detail || {}; (r.gone ? forgetKey(r.gone) : vouchKey(r)).catch(() => {}); }); }
const raw = (s) => atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
async function tell(o) { if (!state || state.state !== 'ok') return false; const k = await browserKey(), m = JSON.stringify({ v: 1, user: who, kid: k.kid, at: Date.now(), ...o }); try { await call('/proof', { m, sig: await signed('st-browser-proof/1\n', m) }); return true; } catch { return false; /* it still signs in; a new browser then asks by email */ } }
/**
 * A new passkey is known to the signer once an approved browser signed for it. `made` is what the passkey itself just answered: its
 * number and key stand there right behind each other, so a server that names another one is not believed.
 */
export async function vouchPasskey(p, made) {
  try { if (!p || made.id !== p.id || !raw(made.response.attestationObject).includes(raw(p.id) + raw(p.pk)) || !(location.hostname === p.rp || location.hostname.endsWith('.' + p.rp))) return; } catch { return; }
  await tell({ passkey: { id: p.id, pk: p.pk, rp: p.rp } });
}
/** A passkey that was removed here may not approve browsers any more either. */
export async function forgetPasskey(id) { if (id) await tell({ gone: id }); }
/**
 * A new API key: the signer gets its fingerprint, so what comes in with the key needs no browser. A key that was made before this
 * browser was approved waits here until it is.
 */
const WAITING = 'st_keys_to_vouch';
const waiting = () => { try { const l = JSON.parse(localStorage.getItem(WAITING)); return Array.isArray(l) ? l : []; } catch { return []; } };
const keep = (l) => { try { if (l.length) localStorage.setItem(WAITING, JSON.stringify(l.slice(-50))); else localStorage.removeItem(WAITING); } catch { /* storage blocked */ } };
async function vouchKey(r) {
  if (!r || typeof r.token !== 'string' || !r.org || !['write', 'full', 'agency'].includes(r.scope) || !state || state.mode === 'off' || state.state === 'nokey') return;
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(r.token)))].map((x) => x.toString(16).padStart(2, '0')).join('');
  keep([...waiting(), { key: h, org: r.org, user: who }]); await sendKeys();
}
async function sendKeys() { if (!state || state.state !== 'ok') return; for (const x of waiting()) if (x.user === who && await tell({ key: x.key, org: x.org })) keep(waiting().filter((y) => y.key !== x.key)); }
async function forgetKey(hash) { if (hash) { keep(waiting().filter((y) => y.key !== hash)); await tell({ goneKey: hash }); } }
