'use strict';
/*
 * The playlist signer. Runs in its own container, own user, no network; the server talks to it
 * over one Unix socket. It makes its own key on first start. Until somebody runs `enforce on` it only
 * reports: it signs what it is given and lists what it WOULD refuse in `notes`.
 * REFUSE_WRONG_CUSTOMER=1 refuses one customer's content on another's screen, also before that.
 */
const fs = require('fs'), path = require('path'), http = require('http'), c = require('crypto'), S = require('./sig'), Pages = require('./pages'), Qr = require('./qr'), Browsers = require('./browsers');
let Wa = null; for (const p of ['@simplewebauthn/server', '../server/node_modules/@simplewebauthn/server']) if (!Wa) try { Wa = require(p); } catch { /* without it only the email way works */ }
/** The release PUBLIC keys, built into this container: what our own widget code is checked against. */
const releaseKeys = () => ['release.pub', 'spare.pub'].map((f) => { try { return fs.readFileSync(path.join(__dirname, f), 'utf8'); } catch { return null; } }).filter(Boolean);
exports.start = ({ dir, socket, refuseWrongCustomer = false, movesListed = false, release = releaseKeys(), log = () => {}, now = Date.now }) => {
  const P = (n) => path.join(dir, n);
  if (!fs.existsSync(P('priv.pem'))) { const k = S.newKey(); fs.writeFileSync(P('priv.pem'), k.privateKey, { mode: 0o600 }); fs.writeFileSync(P('pub.pem'), k.publicKey); }
  if (!fs.existsSync(P('pub.pem'))) fs.writeFileSync(P('pub.pem'), c.createPublicKey(fs.readFileSync(P('priv.pem'))).export({ type: 'spki', format: 'pem' }));   // only the key came back from a backup
  const priv = c.createPrivateKey(fs.readFileSync(P('priv.pem'))), pub = fs.readFileSync(P('pub.pem'), 'utf8');
  let cert = null; try { cert = JSON.parse(fs.readFileSync(P('cert.json'), 'utf8')); } catch { /* self-hosted: screens remember the key */ }
  const devices = new Map();
  const alarm = (l) => { log('ALERT ' + l); try { fs.appendFileSync(P('alerts.log'), new Date().toISOString() + ' ' + l + '\n', { mode: 0o600 }); } catch { /* the log has it */ } };
  /* BLOCKING. Off = screens only report. On = a screen that has seen it refuses unsigned or changed content, remote shell and installs.
   * It travels INSIDE the signature, so a hacked server cannot turn it off. A self-hosted signer must have its key backed up first:
   * nobody else can certify a new one, so losing it would leave every screen waiting for a person. */
  let enforce = fs.existsSync(P('enforce'));
  const setEnforce = (on) => { if (on && !cert && !fs.existsSync(P('backed-up'))) return 'not turned on: run "backup" first and keep the key somewhere safe'; if (on) fs.writeFileSync(P('enforce'), '1'); else try { fs.unlinkSync(P('enforce')); } catch { /* was off */ } enforce = on; log('ENFORCE ' + on); return 'blocking is ' + (on ? 'ON' : 'OFF') + ', screens pick it up with their next playlist'; };
  /* Who owns what: the FIRST answer is kept, so a server hacked later cannot relabel a screen, a file or a
   * widget. (It can still lie about something the signer has never seen.) Append-only, last line wins. */
  const owner = new Map(); try { for (const l of fs.readFileSync(P('owners.jsonl'), 'utf8').split('\n')) if (l) try { const [k, o] = JSON.parse(l); if (o === null) owner.delete(k); else owner.set(k, o); } catch { /* a line cut off by a power loss */ } } catch { /* first start */ }
  const remember = (pairs) => { if (!pairs.length) return; fs.appendFileSync(P('owners.jsonl'), pairs.map((x) => JSON.stringify(x) + '\n').join(''), { mode: 0o600 }); for (const [k, o] of pairs) if (o === null) owner.delete(k); else owner.set(k, o); };
  // Every file and widget named ANYWHERE in the playlist: found here, never taken from the server's list.
  const named = (v, out = new Set(), depth = 0) => { if (depth > 40) throw new Error('nested too deep'); if (v && typeof v === 'object') { if (!Array.isArray(v)) for (const f of ['content_id', 'widget_id']) if (typeof v[f] === 'string' && v[f]) out.add(v[f]); for (const x of Object.values(v)) named(x, out, depth + 1); } return out; };
  const checkOwners = (device, owners, payload) => { const bad = new Set(), fresh = [], see = (k, o) => { if (typeof o !== 'string') return owner.get(k); if (!o && (k[0] === 'd' || !owner.get(k))) return owner.get(k) || ''; if (!owner.get(k)) { fresh.push([k, o]); return o; } if (owner.get(k) !== o) bad.add('wrong-customer:relabelled'); return owner.get(k); };
    const org = see('d:' + device, owners.device);
    const said = owners.items && typeof owners.items === 'object' ? owners.items : {}; let unknown = false;
    for (const id of named(payload)) { const have = see('i:' + id, Object.hasOwn(said, id) ? said[id] : undefined); if (have === undefined) unknown = true; else if (have && have !== org) bad.add('wrong-customer:content'); }   // '' = shared with everyone
    if (!bad.size) remember(fresh); return { org: org || '', bad: [...bad], unknown }; };
  let floor = 0; try { floor = Number(fs.readFileSync(P('floor'), 'utf8')) || 0; } catch { /* first start */ }
  /* ONE number line for playlists, commands, moves and pages: always up, also after a restart with the clock set back.
   * Written ahead, so it costs one write a minute at most. */
  let last = floor; const tick = () => { last = Math.max(Date.now(), last + 1); if (last >= floor) { floor = last + 60e3; fs.writeFileSync(P('floor.tmp'), String(floor)); fs.renameSync(P('floor.tmp'), P('floor')); } return last; };
  /* What each customer's playlists were already seen to use. Only something NEW to that customer counts towards the limit, so day
   * parts, reorders and a server upgrade never trip it, and new material for very many customers at once does. */
  const known = new Map(); try { for (const l of fs.readFileSync(P('known.jsonl'), 'utf8').split('\n')) if (l) try { const [o, h] = JSON.parse(l); if (!known.has(o)) known.set(o, new Set()); known.get(o).add(h); } catch { /* cut off */ } } catch { /* first start */ }
  const things = (v, facts, out = new Set(), depth = 0) => { if (depth > 40) throw new Error('nested too deep'); if (v && typeof v === 'object') { if (!Array.isArray(v)) {
    if (typeof v.content_id === 'string' && v.content_id) out.add('c:' + v.content_id + ':' + String((facts[v.content_id] || {}).sha256 || ''));
    if (typeof v.widget_id === 'string' && v.widget_id) out.add('w:' + v.widget_id);
    if (typeof v.remote_url === 'string' && v.remote_url) out.add('u:' + (v.remote_url.length > 2000 ? v.remote_url.slice(0, 200) + '#' + c.createHash('sha256').update(v.remote_url).digest('hex') : v.remote_url)); }   // all of it: ?page=2 is another page
    for (const k of Object.keys(v)) things(v[k], facts, out, depth + 1); } return out; };
  const short = (x) => c.createHash('sha256').update(x).digest('base64').slice(0, 16);
  const learn = (who, list) => { const had = known.get(who) || new Set(), fresh = [...new Set(list.map(short))].filter((x) => !had.has(x)); if (!fresh.length) return;
    // A browser's word does not lift the brake: a hacked server could use many signed-in people at once.
    for (const kind of new Set(list.map((x) => (x.startsWith('p:') ? 'widget' : 'playlist')))) if (!wide(kind, who)) { alarm(`TOO WIDE ${kind}: browsers signed new material for more than ${limits[kind]} customers in ten minutes${enforce ? ', HELD' : ''}`); if (enforce) throw new Error('refused, new material for too many customers at once: held'); }
    for (const x of fresh) had.add(x); known.set(who, had);
    fs.appendFileSync(P('known.jsonl'), fresh.map((x) => JSON.stringify([who, x]) + '\n').join(''), { mode: 0o600 }); };
  /* THE BROWSER CHECK (browsers.js): new material needs somebody's browser. Our own fixed "paused" page never does. */
  if (!Wa) log('NO PASSKEY CHECK: the library is missing, new browsers are approved by email only');
  const PAUSED = /^w:st-paused-card(?:-trial)?$/, asked = new Map();
  const people = Browsers.make({ file: P('people.json'), now, log, alarm, learn, orgSeen: (org) => known.has(org) || [...owner.values()].includes(org), passkey: Wa && Browsers.passkey(Wa.verifyAuthenticationResponse) });
  const needBrowser = (org, raw, device) => { if (people.mode() === 'off' || people.isAuto(org)) return;
    if (people.mode() === 'watch') return log(`NO BROWSER yet for ${raw.length} new thing(s) on ${device}: would be held`);
    if (org) { const l = asked.get(org) || new Set(); for (const x of raw) { l.delete(x); l.add(x); } while (l.size > 2000) l.delete(l.values().next().value); asked.set(org, l); }
    log(`HELD ${device}: ${raw.length} new thing(s) that no browser signed for`); throw new Error('refused, needs a browser'); };
  /** What the server may ask on behalf of a browser: which of these are new, and what was held lately. */
  const missing = ({ org, payload, facts }) => { if (typeof org !== 'string' || !org || people.mode() === 'off') throw new Error('bad request'); const had = known.get(org), isNew = (x) => !PAUSED.test(x) && !(had && had.has(short(x)));
    return { mode: people.mode(), missing: [...things(payload || {}, facts && typeof facts === 'object' ? facts : {})].filter(isNew), held: [...(asked.get(org) || [])].filter(isNew) }; };
  // Top-level fields that carry code, or that no rule has been written for yet.
  const KNOWN = new Set(['assignments', 'layout', 'orientation', 'background_color', 'timezone', 'playback_order', 'default_content', 'wall_config', 'group_sync', 'power_schedule', 'preload_mode', 'play_log_overlays', 'suspended', 'reason', 'message', 'detail', 'site_cache', 'tz_table', 'tz_tables', 'audience', 'offline_plan', 'provisioning']);
  const empty = (v) => v == null || v === false || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
  const notesFor = (p, facts) => { const n = new Set();
    for (const k of Object.keys(p)) if (!KNOWN.has(k) && !empty(p[k])) n.add('field:' + k);
    const items = [...(p.assignments || [])]; if (p.default_content) items.push(p.default_content);
    for (const a of items) { if (!a) continue;
      if (a.widget_id) n.add('widget-code:' + String(a.widget_type || '?').slice(0, 40));
      else if (a.remote_url) n.add('web-or-stream');
      else if (a.content_id && !facts[a.content_id]) n.add('no-fingerprint'); }
    return [...n].sort(); };
  /* The server gives screens their id, so a hacked one could tell every screen "you are screen A" and send them all what was signed
   * for A. A player therefore keeps the id it was first signed under, and takes a new one only when it stands in here as `was`.
   * The new id INHERITS the customer, so this can never carry a screen to another customer: that takes `forget <new id>` here. */
  const renamed = (device, was) => { if (typeof was !== 'string' || !was || was === device) return ''; const from = owner.get('d:' + was), to = owner.get('d:' + device);
    if (from && to && from !== to) { alarm(`RENAME REFUSED ${was} -> ${device}: another customer's screen`); return ''; }
    if (from && !to) remember([['d:' + device, from]]);
    if (!from && !wide('rename', was)) { alarm(`RENAME REFUSED ${was} -> ${device}: too many unknown screens at once`); return ''; }
    log(`RENAME ${was} -> ${device}`); return was; };
  /* SELF-HOSTED ONLY: the owner's own emergency lock (docs in ops/signer/README.md). The public half of a key the owner keeps off this
   * machine, and the address of their own relay. It travels inside the signature; each screen keeps the FIRST key it sees. */
  let ownLock = null; try { ownLock = JSON.parse(fs.readFileSync(P('own-lock.json'), 'utf8')); } catch { /* none: these screens cannot be locked, and contact nobody */ }
  const setOwnLock = (t) => { if (cert) return 'not here: this signer is certified, its screens use the built-in lock key'; const [k, ...us] = t.trim().split(/\s+/);
    let key; try { const x = c.createPublicKey({ key: Buffer.from(k, 'base64'), type: 'spki', format: 'der' }); if (x.asymmetricKeyDetails.namedCurve !== 'prime256v1') throw new Error('curve'); key = x.export({ type: 'spki', format: 'pem' }); } catch { return 'that is not an emergency PUBLIC key (one line, as "emergency.sh init" prints it)'; }
    if (!us.length || us.length > 2) return 'give one or two addresses of your lock relay'; const urls = []; for (const u of us) try { urls.push(origin(u)); } catch { return 'not an address: ' + u; }
    const other = ownLock && ownLock.key !== key; ownLock = { key, urls }; fs.writeFileSync(P('own-lock.json'), JSON.stringify(ownLock)); log('OWN LOCK ' + S.kid(key) + ' ' + urls.join(' '));
    return 'screens learn it with their next playlist' + (other ? '. NOTE: screens that already have a lock key KEEP it, until they are reset at the screen' : ''); };
  const sign = ({ device, payload, facts, owners, was }) => {
    if (typeof device !== 'string' || !device || !payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('bad request');
    facts = facts && typeof facts === 'object' ? facts : {};
    const from = renamed(device, was), { org, bad, unknown } = checkOwners(device, owners && typeof owners === 'object' ? owners : {}, payload);
    if (bad.length) { log(`WRONG CUSTOMER ${device} ${bad.join(',')}`); if (refuseWrongCustomer || enforce) throw new Error('refused, ' + bad.join(', ')); }
    const who = org || 'screen:' + device, had = known.get(who), extra = [], raw = [...things(payload, facts)].filter((x) => !PAUSED.test(x) && !(had && had.has(short(x)))), fresh = raw.map(short);
    if (fresh.length) {
      needBrowser(org, raw, device);
      if (!wide('playlist', who)) { extra.push('mass-change'); alarm(`TOO WIDE playlist ${device}: new material for more than ${limits.playlist} customers in ten minutes${enforce ? ', HELD' : ''}`); if (enforce) throw new Error('refused, new playlists for too many customers at once: held'); }
      if (!had) known.set(who, new Set(fresh)); else for (const x of fresh) had.add(x);
      fs.appendFileSync(P('known.jsonl'), fresh.map((x) => JSON.stringify([who, x]) + '\n').join(''), { mode: 0o600 }); }
    const h = c.createHash('sha256').update(JSON.stringify([payload, facts, org, enforce, from, ...(ownLock && !cert ? [ownLock] : [])])).digest('hex'), old = devices.get(device);
    let seq = old && old.seq;
    const notes = [...bad, ...extra, ...(unknown ? ['owner-unknown'] : []), ...notesFor(payload, facts)];
    if (!old || old.h !== h) { seq = tick(); devices.set(device, { h, seq }); }
    const m = JSON.stringify({ v: 1, device, ...(from ? { was: from } : {}), org: org ? S.orgTag(org) : '', enforce, ...(ownLock && !cert ? { lock: ownLock } : {}), seq, facts, notes, payload });
    log(`signed ${device} ${seq} ${h.slice(0, 12)} ${notes.join(',')}`);
    return { m, sig: S.sign('playlist', m, priv), pub, cert };
  };
  /* Moving a screen to another server address. With our certificate (hosted): only our own domain, or an address the owner added with
   * `docker exec <signer> node /app/signer.js allow-move <url>`. Self-hosted: any, unless MOVES=listed. The server cannot reach the list. */
  const origin = (u) => { const x = new URL(u); if (!/^https?:$/.test(x.protocol)) throw new Error('bad address'); return x.origin; };
  const mine = (o) => { const h = new URL(o); return h.protocol === 'https:' && !h.port && (h.hostname === 'screentinker.com' || h.hostname.endsWith('.screentinker.com')); };
  let places = []; try { places = JSON.parse(fs.readFileSync(P('moves.json'), 'utf8')); } catch { /* none added */ }
  const allowMove = (u) => { const o = origin(u); if (!places.includes(o)) places.push(o); fs.writeFileSync(P('moves.json'), JSON.stringify(places)); log('ALLOW MOVE ' + o); return o; };
  const signMove = ({ device, payload }) => {
    if (typeof device !== 'string' || !device || !payload || typeof payload.url !== 'string') throw new Error('bad request');
    const o = origin(payload.url);
    if ((cert || movesListed) && !mine(o) && !places.includes(o)) { log(`REFUSED MOVE ${device} ${o}`); throw new Error('refused, this address is not on the allowed list: ' + o); }
    const m = JSON.stringify({ v: 1, device, at: tick(), payload }); log(`signed move ${device} ${o}`);
    return { m, sig: S.sign('move', m, priv), pub, cert }; };
  /* Everything else a server can make a screen do: overlays, remote control, screen share, talk, camera, commands. The server decides
   * WHAT; this decides HOW WIDE: so many different customers in ten minutes, then it stops signing (blocking off: only logged).
   * `docker exec <signer> node /app/signer.js limit control=10`; 0 turns a kind off. The server cannot reach this either. */
  let limits = { playlist: 25, overlay: 25, control: 5, network: 25, command: 25, widget: 25, rename: 25, pin: 25 }; try { limits = { ...limits, ...JSON.parse(fs.readFileSync(P('limits.json'), 'utf8')) }; } catch { /* as above */ }
  const setLimit = (t) => { const [k, n] = t.split('='); if (!Object.hasOwn(limits, k) || !/^\d{1,6}$/.test(n || '')) return 'use one of: ' + Object.keys(limits).map((x) => x + '=' + limits[x]).join(' '); limits[k] = Number(n); fs.writeFileSync(P('limits.json'), JSON.stringify(limits)); log('LIMIT ' + t); return 'limit ' + t; };
  const KIND = { 'device:pip-show': 'overlay', 'device:screenshare-start': 'overlay', 'device:talk-start': 'overlay', 'device:remote-start': 'control', 'device:remote-touch': 'control', 'device:remote-key': 'control', 'device:live-publish': 'control', 'device:command': 'command',
    'device:wifi-networks': 'network', 'device:trigger-wire': 'command', 'device:settings-pin': 'pin', 'device:content-delete': 'command' };
  const used = new Map(), near = new Map();
  /** Room for one more in this kind's ten minutes? Whoever is already in goes on. */
  const wide = (kind, who) => { const now = Date.now(); if (!used.has(kind)) used.set(kind, new Map()); const u = used.get(kind); for (const [k, at] of u) if (now - at > 600e3) u.delete(k);
    if (!limits[kind] || (!u.has(who) && u.size >= limits[kind])) { if (!enforce) u.set(who, now); return false; } u.set(who, now);
    // Halfway is worth a word while nothing is held yet: growth, or the start of something. Once an hour at most.
    if (limits[kind] >= 10 && u.size >= Math.ceil(limits[kind] / 2) && !(near.get(kind) > now - 3600e3)) { near.set(kind, now); alarm(`HALFWAY ${kind}: ${u.size} customers in ten minutes, the limit is ${limits[kind]}. Nothing is held yet. If this is normal: limit ${kind}=${limits[kind] * 2}`); }
    return true; };
  /* The meeting-room code in a screen's corner: its address and QR code are what people act on, so they are CHECKED, not counted (a
   * code changes every ten minutes on every screen that shows one). Hosted: our own domain or an allowed address. Self-hosted: any
   * address it already used before blocking, or an allowed one. The QR code is drawn here again, from the text that was checked. */
  let shares = []; try { shares = JSON.parse(fs.readFileSync(P('shares.json'), 'utf8')); } catch { /* none yet */ }
  const signCode2 = async (device, p) => {
    const out = { code: null }; if (p.code != null) {
      if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(p.code)) throw new Error('refused, not a room code');
      out.code = p.code; out.url = '/share'; out.qr = null; if (Number.isFinite(p.expires_at)) out.expires_at = p.expires_at;
      if (p.url && p.url !== '/share') { let o = ''; try { o = origin(String(p.url)); } catch { /* refused below */ }
        if (!o || p.url !== o + '/share') throw new Error('refused, not a share address');
        if (!(cert && mine(o)) && !places.includes(o) && !shares.includes(o)) {
          if (cert || enforce) { alarm(`SHARE ADDRESS ${device} ${o}`); if (enforce) throw new Error('refused, this share address is not on the allowed list: ' + o); }
          else { shares.push(o); fs.writeFileSync(P('shares.json'), JSON.stringify(shares)); log('SHARE ADDRESS ' + o); } }
        out.url = p.url; if (p.qr) out.qr = await Qr.png(`${o}/share?code=${p.code}`); } }
    const m = JSON.stringify({ v: 1, device, event: 'device:screenshare-code', at: tick(), payload: out });
    return { m, sig: S.sign('command', m, priv), pub, cert }; };
  // A screen is told its PIN at every reconnect: only a PIN that is new for it counts. Kept as a keyed hash, never the PIN.
  const pinTag = (device, pin) => c.createHmac('sha256', priv.export({ type: 'pkcs8', format: 'der' })).update(device + '\n' + pin).digest('base64').slice(0, 22);
  const signCommand = ({ device, event, payload }) => {
    if (event === 'device:screenshare-code' && typeof device === 'string' && device && payload && typeof payload === 'object') return signCode2(device, payload);
    if (typeof device !== 'string' || !device || !Object.hasOwn(KIND, event) || !payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('bad request');
    const kind = event === 'device:command' && ['http_request', 'onvif_relay'].includes(payload.type) ? 'network' : KIND[event], who = owner.get('d:' + device) || 'screen:' + device;   // a screen nobody has vouched for counts by itself
    const tag = event === 'device:settings-pin' && pinTag(device, String(payload.settings_pin)), had = tag && owner.get('p:' + device);
    if (tag ? had !== tag && (had || enforce) && !wide(kind, who) : !wide(kind, who)) { alarm(`TOO WIDE ${kind} ${device}`); if (enforce) throw new Error(`refused, ${kind} for too many customers at once`); }
    if (tag && had !== tag) remember([['p:' + device, tag]]);
    const m = JSON.stringify({ v: 1, device, event, at: tick(), payload });
    if (!/remote-(touch|key)/.test(event)) log(`signed ${kind} ${device} ${payload.type || event}`);
    return { m, sig: S.sign('command', m, priv), pub, cert }; };
  /* WIDGET PAGES. The list of our own widget code comes with each server release, signed with the release key: the server hands it
   * over, but cannot make one. Never an older list than the one we have. */
  let codeList = [], codeAt = 0; const readList = (o) => { if (!release.some((k) => S.verify('code', o.manifest, o.sig, k))) throw new Error('refused, this widget code list is not signed with the release key'); const l = JSON.parse(o.manifest); if (!(l.at >= codeAt) || !Array.isArray(l.scripts)) throw new Error('refused, older widget code list'); codeAt = l.at; codeList = l.scripts; return l; };
  try { readList(JSON.parse(fs.readFileSync(P('widget-code.json'), 'utf8'))); } catch { /* none yet: every script counts as somebody's code */ }
  const signCode = (o) => { const was = codeAt, l = readList(o); if (l.at !== was) { fs.writeFileSync(P('widget-code.json'), JSON.stringify({ manifest: o.manifest, sig: o.sig })); log(`WIDGET CODE LIST ${new Date(l.at).toISOString()} ${l.scripts.length} scripts`); } return { at: codeAt, scripts: codeList.length }; };
  // What each widget was already seen to contain: only NEW code or a new outside address counts.
  const seen = new Map(); try { for (const l of fs.readFileSync(P('pages.jsonl'), 'utf8').split('\n')) if (l) try { const [w, k] = JSON.parse(l); if (!seen.has(w)) seen.set(w, new Set()); seen.get(w).add(k); } catch { /* cut off */ } } catch { /* first start */ }
  // The server's own address. The first one it ever names is taken; a different one later is treated as any outside address.
  let home = ''; try { home = fs.readFileSync(P('home'), 'utf8'); } catch { /* first page */ }
  const ownHost = (h, at) => { if (!home && (h || at)) { home = h = String(at || h).toLowerCase(); fs.writeFileSync(P('home'), h); log('OWN ADDRESS ' + h); } return [home, ...places.map((x) => new URL(x).host)]; };
  const signPage = ({ device, widget, rev, transparent, html, csp, self, home: at, owner: said }) => {
    if (typeof device !== 'string' || !device || typeof widget !== 'string' || !widget || typeof html !== 'string') throw new Error('bad request');
    const { org, bad } = checkOwners(device, said && typeof said === 'object' ? said : {}, { widget_id: widget });
    if (bad.length) { log(`WRONG CUSTOMER ${device} widget ${widget}`); if (refuseWrongCustomer || enforce) throw new Error('refused, ' + bad.join(', ')); }
    const { code, hosts } = Pages.look(html, codeList, ownHost(String(self || '').toLowerCase(), at)), k = Pages.sha(JSON.stringify([code, hosts])).slice(0, 16), had = seen.get(widget), notes = [];
    if (code.length) notes.push('own-code:' + code.length); if (hosts.length) notes.push('outside:' + hosts.slice(0, 3).join('+'));
    const page = `p:${widget}:${k}`, vouched = known.get(org) && known.get(org).has(short(page));
    if ((code.length || hosts.length) && !(had && had.has(k)) && !vouched) {
      needBrowser(org, [page], device);
      if (!wide('widget', org || 'screen:' + device)) { alarm(`TOO WIDE widget ${device} ${widget} ${notes.join(',')}`); if (enforce) throw new Error('refused, new widget code for too many customers at once'); }
      if (!had) seen.set(widget, new Set([k])); else had.add(k); fs.appendFileSync(P('pages.jsonl'), JSON.stringify([widget, k]) + '\n', { mode: 0o600 }); log(`NEW CODE ${widget} ${notes.join(',')}`); }
    const m = JSON.stringify({ v: 1, device, widget, rev: Number(rev) || 0, transparent: !!transparent, at: tick(), csp: String(csp || ''), notes, html });
    return { m, sig: S.sign('page', m, priv), pub, cert }; };
  /** What a browser has to sign for before a page of this widget with new code or a new address may go out. Signs nothing. */
  const lookPage = ({ org, widget, html, self, home: at }) => { if (typeof widget !== 'string' || typeof html !== 'string') throw new Error('bad request'); const { code, hosts } = Pages.look(html, codeList, ownHost(String(self || '').toLowerCase(), at)), k = Pages.sha(JSON.stringify([code, hosts])).slice(0, 16), t = `p:${widget}:${k}`;
    return { thing: (code.length || hosts.length) && !(seen.has(widget) && seen.get(widget).has(k)) && !(known.get(org) && known.get(org).has(short(t))) ? t : null }; };
  // A screen really sold or moved to another customer: `docker exec <signer> node /app/signer.js forget <id>`, or `forget all` after a
  // clean-up. The socket sits in the signer's own key folder, so the server cannot reach it.
  const tookBackup = () => { fs.writeFileSync(P('backed-up'), new Date().toISOString()); log('BACKUP TAKEN'); };
  const ADMIN = { limit: (x) => setLimit(x) + '\n', enforce: (x) => (/^(on|off)$/.test(x) ? setEnforce(x === 'on') : 'on or off') + '\n',
    backup: () => { tookBackup(); return JSON.stringify({ signer_backup: 1, at: new Date().toISOString(), files: Object.fromEntries(KEEP.filter((f) => fs.existsSync(P(f))).map((f) => [f, fs.readFileSync(P(f), 'utf8')])) }) + '\n'; },
    'backup-key': () => { tookBackup(); return fs.readFileSync(P('priv.pem')); },
    'allow-move': (x) => { try { return 'allowed: ' + allowMove(x) + '\n'; } catch { return 'not a server address\n'; } },
    'own-lock': (x) => setOwnLock(x) + '\n',
    alerts: () => { try { return fs.readFileSync(P('alerts.log')); } catch { return 'none\n'; } },
    forget: (id) => { if (id === 'all') { fs.rmSync(P('owners.jsonl'), { force: true }); owner.clear(); devices.clear(); log('FORGET ALL'); return 'forgotten: every screen and file owner\n'; }
      remember([['d:' + id, null], ['i:' + id, null], ['p:' + id, null]]); devices.delete(id); log('FORGET ' + id); return 'forgotten: ' + id + '\n'; } };
  for (const [k, f] of Object.entries(people.admin)) ADMIN[k] = (x) => f(x || '') + '\n';
  const CALLS = { '/sign': sign, '/move': signMove, '/command': signCommand, '/page': signPage, '/code': signCode, '/browser': people.hello, '/press': people.press, '/proof': people.proof, '/key-proof': people.keyProof, '/people': people.people, '/keys': people.keys, '/keys-gone': people.keysGone, '/missing': missing, '/look': lookPage };
  const admin = P('admin.sock'); try { fs.unlinkSync(admin); } catch { /* none */ }
  const adm = http.createServer((q, r) => { const t = decodeURIComponent(q.url.slice(1)), i = t.indexOf(' '), k = i < 0 ? 'forget' : t.slice(0, i); r.end(Object.hasOwn(ADMIN, k) ? ADMIN[k](i < 0 ? t : t.slice(i + 1)) : 'no such command\n'); }); adm.listen(admin, () => fs.chmodSync(admin, 0o600));
  try { fs.unlinkSync(socket); } catch { /* none */ }
  const srv = http.createServer((q, r) => { const parts = []; let n = 0; q.on('data', (d) => { n += d.length; if (n > 8e6) q.destroy(); else parts.push(d); });
    q.on('end', async () => { let o; try { if (q.method !== 'POST' || !Object.hasOwn(CALLS, q.url)) throw new Error('no such call'); o = await CALLS[q.url](JSON.parse(Buffer.concat(parts).toString())); } catch (e) { r.statusCode = 400; o = { error: e.message }; } r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(o)); }); });
  return new Promise((ok) => srv.listen(socket, () => { fs.chmodSync(socket, 0o660); ok({ pub, stop: () => new Promise((x) => { adm.close(); srv.close(x); srv.closeAllConnections(); }) }); }));
};
/* Bring a signer back, BEFORE it is started: `docker run -i --rm -v <key volume>:/key <image> node signer.js restore < backup`. Takes the
 * whole backup, or just the private key (from paper). With only the key nobody can say whether blocking was on, so it comes back ON:
 * a restore must never quietly turn protection off. */
const KEEP = ['priv.pem', 'pub.pem', 'cert.json', 'enforce', 'backed-up', 'owners.jsonl', 'moves.json', 'limits.json', 'home', 'pages.jsonl', 'known.jsonl', 'widget-code.json', 'floor', 'own-lock.json', 'shares.json', 'people.json'];
exports.restore = (dir, text) => {
  const P = (n) => path.join(dir, n); if (fs.existsSync(P('priv.pem'))) throw new Error('there is already a key here; use an empty volume');
  const files = /^\s*-----BEGIN/.test(text) ? { 'priv.pem': text, enforce: '1', 'backed-up': 'restored from the key' } : JSON.parse(text).files;
  c.createPrivateKey(files['priv.pem']); for (const f of KEEP) if (typeof files[f] === 'string') fs.writeFileSync(P(f), files[f], { mode: 0o600 });
  return `restored ${Object.keys(files).length} files, blocking is ${files.enforce ? 'on' : 'off'}` + (files['cert.json'] || files['pub.pem'] ? '' : '. Only the key: put cert.json back too if this is the hosted signer'); };
const cli = process.argv[2], arg = process.argv.slice(3).join(' ');
if (require.main === module && cli === 'restore') { try { console.log(exports.restore('/key', fs.readFileSync(0, 'utf8'))); } catch (e) { console.error('not restored: ' + e.message); process.exit(1); } }
else if (require.main === module && (['backup', 'backup-key', 'alerts', 'browsers', 'people', 'browser-relearn', 'browser-check', 'browser-auto', 'outbox', 'outbox-mail'].includes(cli) || (['forget', 'allow-move', 'enforce', 'limit', 'own-lock', 'browser-links', 'browser-accept', 'person-allow', 'person-email', 'outbox-done'].includes(cli) && arg))) http.get({ socketPath: '/key/admin.sock', path: '/' + encodeURIComponent(cli + ' ' + (arg || '')) }, (r) => r.pipe(process.stdout));
else if (require.main === module) exports.start({ dir: '/key', refuseWrongCustomer: process.env.REFUSE_WRONG_CUSTOMER === '1', movesListed: process.env.MOVES === 'listed', socket: process.env.SIGNER_SOCKET || '/run/sign/sign.sock', log: console.log }).then((s) => console.log('signer ready, key ' + S.kid(s.pub)));
