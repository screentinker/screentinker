'use strict';
/*
 * WHO ASKED FOR THIS? With the browser check on, material that is new for a customer is signed only when a browser that belongs to
 * one of that customer's people signed for it first. The server passes messages on, but it cannot stand in for a browser:
 *   - a browser makes its own key, which cannot be copied out of it, and signs here with it;
 *   - a browser we have not met waits until its owner says yes in an email that THIS program writes, or uses a passkey we know;
 *   - who works for which customer, and at which address, is what we learned first. The server cannot change it later.
 * What it cannot do: the server also makes the web page, so while somebody is signed in a hacked server can misuse that browser.
 *
 *   off     nothing is asked, nobody is mailed
 *   watch   browsers are approved and people are learned, but nothing is refused. Run it like this first.
 *   on      new material without a browser is not signed
 */
const fs = require('fs'), c = require('crypto'), S = require('./sig');
const DAY = 86400e3, LINK_LIFE = DAY, REJECT_LIFE = 30 * DAY, IDLE = 120 * DAY, MAX_BROWSERS = 20, MAX_ORGS = 5000, MAILS_AN_HOUR = 5;
const hash = (t) => c.createHash('sha256').update(String(t)).digest('hex');
/** Text that came from the server and ends up in an email: no links, no line breaks, short. */
const plain = (s, n = 60) => String(s == null ? '' : s).replace(/[^\p{L}\p{N} ,()_+-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const isMail = (s) => typeof s === 'string' && s.length <= 254 && /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+$/.test(s);      // no dot needed: admin@localhost is somebody's address
const masked = (s) => s.replace(/^(.)[^@]*/, '$1***');
const isId = (s) => typeof s === 'string' && s.length > 0 && s.length <= 128;
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

/** `learn(org, things)`: from now on these are known for that customer. `orgSeen(org)`: does it already own a screen or a file? */
exports.make = ({ file, log, alarm, learn, orgSeen, now = Date.now, passkey = null }) => {
  let st = { mode: 'off', links: '', people: {}, tokens: {}, keys: {}, auto: [], outbox: [] };
  try { st = { ...st, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { if (e.code !== 'ENOENT') throw new Error('cannot read who may sign (' + e.message + '); put the backup back'); }
  const save = () => { fs.writeFileSync(file + '.tmp', JSON.stringify(st), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); };
  const told = new Map(), sent = new Map();      // person -> when we mailed them, for the hourly limit
  const code = (kid) => kid.slice(0, 6).toUpperCase().replace(/(...)/, '$1-');

  const mayMail = (uid) => { const t = now(), l = (sent.get(uid) || []).filter((x) => t - x < 3600e3); if (l.length >= MAILS_AN_HOUR) { sent.set(uid, l); if (!(told.get(uid) > t - 3600e3)) { told.set(uid, t); alarm(`MAIL LIMIT: more than ${MAILS_AN_HOUR} in an hour for ${masked(own(st.people, uid).email)}: somebody may be trying browsers. If it is them: browser-accept ${uid} <code>`); } return false; } l.push(t); sent.set(uid, l); return true; };
  const mail = (to, subject, text) => { st.outbox.push({ id: c.randomBytes(6).toString('hex'), to, subject, text }); if (st.outbox.length > 500) { st.outbox.shift(); alarm('MAIL is not being sent: more than 500 are waiting'); } };
  /** The token itself is only in the email; here is its fingerprint. After the # it is not sent to the server until a person presses the button. */
  const link = (act, t, life) => { const k = c.randomBytes(24).toString('base64url'); st.tokens[hash(k)] = { act, ...t, until: now() + life }; return `${st.links}/api/auth/browser-check/confirm#${act}.${k}`; };
  const dropTokens = (test) => { for (const [h, t] of Object.entries(st.tokens)) if (t.until < now() || test(t)) delete st.tokens[h]; };

  const askOwner = (uid, p, kid, b, again) => {
    if (!mayMail(uid)) return false; dropTokens((t) => t.kid === kid && t.uid === uid && t.act !== 'join' && t.act !== 'nojoin');
    const others = Object.entries(p.browsers).filter(([k, x]) => k !== kid && x.state === 'ok').length, t = { uid, kid };
    mail(p.email, 'Approve a new browser for ScreenTinker?', [
      `Somebody signed in as ${p.email} with a browser we have not seen before.`, '',
      `Browser: ${b.name || 'unknown'}`, `Code: ${code(kid)}  (the ScreenTinker page in that browser shows the same code)`, '',
      'WAS IT YOU? Pick one:', '',
      `Add this browser and keep ${others ? `the ${others} you already use` : 'any others'}:`, link('add', t, LINK_LIFE), '',
      'Use only this browser, and sign out the others for publishing (choose this for a new or replaced computer):', link('new', t, LINK_LIFE), '',
      'NOT YOU? Reject it, then change your password:', link('reject', t, REJECT_LIFE), '',
      'Until you choose, nothing new that this browser adds is sent to your screens. They keep playing what they have.', 'The first two links work for one day.'].join('\n'));
    if (!again) log(`BROWSER ${code(kid)} waits for ${masked(p.email)}`); return true; };
  /** Somebody new says they work for a customer we know: only a person of that customer can say so. */
  const askColleague = (uid, p, org) => {
    if (own(p.asked || {}, org) > now() - DAY) return;
    const who = Object.entries(st.people).filter(([id, x]) => id !== uid && x.orgs.includes(org) && Object.values(x.browsers).some((b) => b.state === 'ok')).slice(0, 3);
    const all = who.length ? who : Object.entries(st.people).filter(([id, x]) => id !== uid && x.orgs.includes(org)).slice(0, 3);
    if (!all.length) { alarm(`PERSON ${masked(p.email)} says they belong to a customer whose people we do not know. If that is right: person-allow ${uid} ${org}`); (p.asked ||= {})[org] = now(); return; }
    (p.asked ||= {})[org] = now();
    for (const [id, x] of all) if (mayMail(id)) mail(x.email, 'Let a new person publish to your screens?', [
      `${p.email} (${p.name || 'no name given'}) was added to your ScreenTinker organization and wants to put content on your screens.`, '',
      'Yes, let them:', link('join', { uid, org }, LINK_LIFE * 7), '', 'No:', link('nojoin', { uid, org }, LINK_LIFE * 7), '', 'If you do not know this person, press No and check who can sign in.'].join('\n'));
    log(`PERSON ${masked(p.email)} waits for a colleague`); };

  const places = (uid, p, orgs) => { const wait = [];
    for (const org of orgs) { if (p.orgs.includes(org)) continue;
      const empty = !orgSeen(org) && !Object.entries(st.people).some(([id, x]) => id !== uid && x.orgs.includes(org));
      if (!st.wasOn || empty) p.orgs.push(org);                           // still learning, or a customer nobody has seen before: their first person
      else if (!(p.refused || []).includes(org)) { askColleague(uid, p, org); wait.push(org); } else wait.push(org); }
    return wait; };
  /* A rejected browser is remembered by itself: the list of browsers is short, and somebody could push it out with new ones. */
  const rejected = (p, kid) => (p.rejected || []).includes(kid);
  const reject = (p, kid) => { if (!rejected(p, kid)) (p.rejected ||= []).push(kid); const b = own(p.browsers, kid); if (b) b.state = 'refused'; };
  const approve = (p, b, by) => { b.state = 'ok'; b.by = by; b.used = now(); p.had = true; };
  const keyOf = (b64) => { const k = c.createPublicKey({ key: Buffer.from(String(b64), 'base64'), type: 'spki', format: 'der' }); if (!k.asymmetricKeyDetails || k.asymmetricKeyDetails.namedCurve !== 'prime256v1') throw new Error('bad request'); return k; };
  const need = () => { if (st.mode === 'off') throw new Error('the browser check is off'); };

  return {
    mode: () => st.mode, isAuto: (org) => st.auto.includes(org),
    /** A signed-in browser introduces itself. Asked again at every start of the dashboard; that costs nothing when it is known. */
    hello: async ({ user, email, name, orgs, pub, sig, agent, again, touch }) => {
      if (st.mode === 'off') return { mode: 'off' };
      if (!pub) return { mode: st.mode };                  // a page opened over http: browsers make no keys there
      if (!isId(user) || !isMail(email) || !Array.isArray(orgs) || orgs.length > MAX_ORGS || !orgs.every(isId)) throw new Error('bad request');
      const key = keyOf(pub), kid = S.kid(key); const has = S.verify('browser', JSON.stringify([user, kid]), sig, key);
      // A passkey we know that signed for this very key is as good: at sign-in the browser cannot name its person yet.
      const known = own(st.people, user), k = touch && passkey && known && own(known.passkeys, String(touch.response && touch.response.id));
      const touched = !!k && await passkey({ key: k, response: touch.response, challenge: exports.challenge(touch.nonce, pub) });
      if (!has && !touched) throw new Error('refused, that browser does not have this key');
      let p = own(st.people, user);
      if (!p) p = st.people[user] = { email: email.toLowerCase(), name: plain(name), orgs: [], browsers: {}, passkeys: {} };
      else if (p.email !== email.toLowerCase() && p.told !== email.toLowerCase()) { p.told = email.toLowerCase(); alarm(`EMAIL of ${masked(p.email)} is said to be ${masked(email)} now: still using the old one. If that is right: person-email ${user} <address>`); }
      const wait = places(user, p, orgs); let b = own(p.browsers, kid);
      if (b && b.state === 'ok' && now() - b.used > IDLE) b.state = 'waiting';      // not seen for months: ask once more
      if (rejected(p, kid)) { save(); return { mode: st.mode, state: 'refused', code: code(kid), email: masked(p.email), mailed: false, joining: wait }; }
      if (!b) { const l = Object.entries(p.browsers).sort((x, y) => (x[1].used || 0) - (y[1].used || 0)); if (l.length >= MAX_BROWSERS) delete p.browsers[(l.find((x) => x[1].state !== 'ok') || l[0])[0]]; b = p.browsers[kid] = { pub, state: 'waiting', name: plain(agent), used: now(), mailed: 0 }; }
      /* ⚠️ A passkey shows that the PERSON is there. Which browser key it was asked about, the server chose, so a hacked one could name
       * its own while somebody signs in. So a passkey lets in only a person's very first browser, or one that was approved before and
       * not used for months. For every other the email decides. And each touch counts once. */
      const touch1 = touched && hash(exports.challenge(touch.nonce, pub)), mayTouch = touch1 && !(p.spent || []).includes(touch1) && (b.by || (!p.had && !(p.rejected || []).length));
      if (b.state === 'waiting' && mayTouch) {
          approve(p, b, 'passkey'); (p.spent ||= []).push(touch1); log(`BROWSER ${code(kid)} accepted with a passkey of ${masked(p.email)}`);
          mail(p.email, 'A new browser was added to ScreenTinker', [`You signed in with your passkey, so this browser can publish to your screens now.`, '', `Browser: ${b.name || 'unknown'}`, `Code: ${code(kid)}`, '', 'Not you? Remove it:', link('reject', { uid: user, kid }, REJECT_LIFE)].join('\n')); }
      let mailed = true;
      if (has && b.state === 'waiting' && (!b.mailed || (again && now() - b.mailed > 60e3))) { mailed = askOwner(user, p, kid, b, again); if (mailed) b.mailed = now(); }
      if (b.state === 'ok') b.used = now();
      save(); return { mode: st.mode, state: b.state, code: code(kid), email: masked(p.email), mailed, joining: wait };
    },
    /** What a person pressed. Taking a browser away works for a month, also after it was accepted. */
    press: ({ token }) => {
      dropTokens(() => false); const t = own(st.tokens, hash(String(token || '').slice(0, 200))), p = t && own(st.people, t.uid); if (!t || !p) throw new Error('refused, this link was used already or is too old');
      if (t.act === 'join' || t.act === 'nojoin') { dropTokens((x) => x.uid === t.uid && x.org === t.org); if (t.act === 'join') { p.orgs.push(t.org); p.refused = (p.refused || []).filter((x) => x !== t.org); } else { (p.refused ||= []).push(t.org); p.orgs = p.orgs.filter((x) => x !== t.org); }
        log(`PERSON ${masked(p.email)} ${t.act === 'join' ? 'let in' : 'refused'} by a colleague`); save(); return { did: t.act, email: masked(p.email) }; }
      if (t.act === 'nopass') { delete p.passkeys[t.pass]; dropTokens((x) => x.uid === t.uid && x.pass === t.pass); alarm(`PASSKEY REJECTED by ${masked(p.email)}: somebody else may have been in their account`); save(); return { did: 'nopass' }; }
      if (t.act === 'nokey') { delete st.keys[t.key]; dropTokens((x) => x.key === t.key); alarm(`API KEY REJECTED by ${masked(p.email)}: somebody else may have been in their account`); save(); return { did: 'nokey' }; }
      const b = own(p.browsers, t.kid); if (!b && t.act !== 'reject') throw new Error('refused, that browser is gone');
      if (t.act === 'reject') { reject(p, t.kid); dropTokens((x) => x.uid === t.uid && x.kid === t.kid); alarm(`BROWSER ${code(t.kid)} REJECTED by ${masked(p.email)}: somebody else may have their password`); }
      else { if (t.act === 'new') for (const k of Object.keys(p.browsers)) if (k !== t.kid && p.browsers[k].state !== 'refused') { delete p.browsers[k]; dropTokens((x) => x.uid === t.uid && x.kid === k); }
        approve(p, b, 'email'); dropTokens((x) => x.uid === t.uid && x.kid === t.kid && x.act !== 'reject'); log(`BROWSER ${code(t.kid)} ${t.act === 'new' ? 'is now the only one' : 'added'} for ${masked(p.email)}`); }
      save(); return { did: t.act, code: code(t.kid), browsers: Object.values(p.browsers).filter((x) => x.state === 'ok').length };
    },
    /** "I put this there": a list of things for one customer, or a new passkey, signed by an accepted browser. */
    proof: ({ m, sig }) => {
      need(); if (typeof m !== 'string' || m.length > 1e6) throw new Error('bad request'); const o = JSON.parse(m), p = isId(o.user) && own(st.people, o.user), b = p && isId(o.kid) && own(p.browsers, o.kid);
      if (!b || b.state !== 'ok') throw new Error('refused, this browser is not approved'); if (!S.verify('proof', m, sig, keyOf(b.pub))) throw new Error('refused, not signed by this browser');
      b.used = now();
      if (o.passkey) { const k = o.passkey; if (!isId(k.rp) || typeof k.id !== 'string' || k.id.length > 1400 || typeof k.pk !== 'string' || k.pk.length > 4000) throw new Error('bad request'); if (Object.keys(p.passkeys).length >= 50 && !own(p.passkeys, k.id)) throw new Error('refused, too many passkeys');
        const fresh = !own(p.passkeys, k.id); p.passkeys[k.id] = { id: k.id, pk: k.pk, rp: k.rp }; log(`PASSKEY added for ${masked(p.email)}`);
        if (fresh) mail(p.email, 'A passkey was added to ScreenTinker', ['A passkey was added to your account. Whoever holds it can approve new browsers without an email.', '', 'Not you? Remove it, then change your password:', link('nopass', { uid: o.user, pass: k.id }, REJECT_LIFE)].join('\n')); save(); return { ok: true }; }
      if (typeof o.key === 'string') { if (!/^[0-9a-f]{64}$/.test(o.key) || !isId(o.org)) throw new Error('bad request'); if (!p.orgs.includes(o.org)) throw new Error('refused, not one of this customer\'s people');
        const had = own(st.keys, o.key); if (had && had.org !== o.org) throw new Error('refused, that key belongs to another customer'); if (!had && Object.values(st.keys).filter((k) => k.uid === o.user).length >= 200) throw new Error('refused, too many keys'); st.keys[o.key] = had || { uid: o.user, org: o.org }; log(`API KEY added for ${masked(p.email)}`);
        if (!had) mail(p.email, 'An API key was added to ScreenTinker', ['An API key was created in your account. Whoever has it can put content on your screens without a browser.', '', 'Not you? Remove it, then change your password:', link('nokey', { uid: o.user, key: o.key }, REJECT_LIFE)].join('\n')); save(); return { ok: true }; }
      if (typeof o.goneKey === 'string') { const k = own(st.keys, o.goneKey); if (k && p.orgs.includes(k.org)) { delete st.keys[o.goneKey]; log('API KEY removed'); save(); } return { ok: true }; }
      if (typeof o.gone === 'string') { delete p.passkeys[o.gone]; dropTokens((x) => x.uid === o.user && x.pass === o.gone); log(`PASSKEY removed for ${masked(p.email)}`); save(); return { ok: true }; }
      if (!p.orgs.includes(o.org)) throw new Error('refused, not one of this customer\'s people');
      if (!Array.isArray(o.things) || !o.things.length || o.things.length > 2000 || !o.things.every((x) => typeof x === 'string' && x.length <= 4000)) throw new Error('bad request');
      learn(o.org, o.things); log(`PROOF ${code(o.kid)} ${o.things.length} thing(s)`); save(); return { ok: true, learned: o.things.length };
    },
    /** Content that came in with a customer's own API key. The key itself is the proof: we know its fingerprint, and whose it is. */
    keyProof: ({ key, things }) => {
      need(); const k = typeof key === 'string' && key.length <= 200 && own(st.keys, hash(key)), p = k && own(st.people, k.uid); if (!k || !p || !p.orgs.includes(k.org)) throw new Error('refused, we do not know this key');
      if (!Array.isArray(things) || !things.length || things.length > 2000 || !things.every((x) => typeof x === 'string' && x.length <= 4000)) throw new Error('bad request');
      learn(k.org, things); log(`KEY PROOF ${things.length} thing(s)`); return { ok: true, org: k.org, learned: things.length };
    },
    /** While we are still learning, the server may tell us who everybody is: each person once, and never another address for one we
     *  know. Once the check was on it may not, also not after it was turned off for a while. */
    people: ({ list }) => {
      if (st.wasOn) throw new Error('refused, the browser check is or was on: people are not taken from the server any more'); need(); let n = 0;
      if (!Array.isArray(list)) throw new Error('bad request');
      for (const x of list) { if (!x || !isId(x.user) || !isMail(x.email) || !Array.isArray(x.orgs)) continue; n++;
        const p = (own(st.people, x.user) || (st.people[x.user] = { email: x.email.toLowerCase(), name: plain(x.name), orgs: [], browsers: {}, passkeys: {} })); if (p.listed) continue; p.listed = true; p.orgs = [...new Set([...p.orgs, ...x.orgs.filter(isId)])];
        for (const k of x.passkeys || []) if (typeof k.id === 'string' && typeof k.pk === 'string' && isId(k.rp)) p.passkeys[k.id] = { id: k.id, pk: k.pk, rp: k.rp };
        for (const k of x.keys || []) if (k && /^[0-9a-f]{64}$/.test(k.hash) && p.orgs.includes(k.org) && !own(st.keys, k.hash)) st.keys[k.hash] = { uid: x.user, org: k.org }; }
      save(); log(`PEOPLE ${n} learned`); return { ok: true, people: n };
    },
    /** Keys that were taken back in any way (a disabled account, an administrator) go here too. The server can only have keys removed. */
    keys: () => ({ keys: st.mode === 'off' ? [] : Object.keys(st.keys) }),
    keysGone: ({ gone }) => { if (!Array.isArray(gone)) throw new Error('bad request'); let n = 0; for (const h of gone) if (own(st.keys, h)) { delete st.keys[h]; n++; } if (n) { save(); log(`API KEY removed: ${n} no longer valid on the server`); } return { ok: true, gone: n }; },
    admin: {
      'browser-check': (x) => { const [m] = x.trim().split(/\s+/); if (!['off', 'watch', 'on'].includes(m)) return `it is ${st.mode}. Use off, watch or on`;
        if (m !== 'off' && !st.links) return 'first say which address the links in the emails open: browser-links https://your.server';
        if (m === 'on' && !Object.values(st.people).some((p) => Object.values(p.browsers).some((b) => b.state === 'ok'))) return 'not turned on: no browser is approved yet, so nobody could publish. Use "browser-check watch" first';
        const l = Object.values(st.people), ok = l.filter((p) => Object.values(p.browsers).some((b) => b.state === 'ok')).length;
        st.mode = m; if (m === 'on') st.wasOn = true; save(); log('BROWSER CHECK ' + m); if (m !== 'on') return 'the browser check is ' + m;
        return `the browser check is on. Learned from the server so far: ${l.length} people (${ok} with an approved browser), ${l.reduce((n, p) => n + Object.keys(p.passkeys).length, 0)} passkeys, ${Object.keys(st.keys).length} API keys.\nLook through them once with "people": from now on nobody is added without an email`; },
      people: () => Object.entries(st.people).map(([uid, p]) => `${p.email}  (${uid})\n   organizations: ${p.orgs.join(', ') || 'none'}\n   passkeys: ${Object.keys(p.passkeys).length}, API keys: ${Object.values(st.keys).filter((k) => k.uid === uid).length}, approved browsers: ${Object.values(p.browsers).filter((b) => b.state === 'ok').length}`).join('\n') || 'none',
      // After the check was off for a long time: learn new people from the server again, as in the first weeks.
      'browser-relearn': () => { if (st.mode === 'on') return 'first "browser-check watch"'; st.wasOn = false; for (const p of Object.values(st.people)) delete p.listed; save(); log('BROWSER RELEARN'); return 'people are learned from the server again, until the next "browser-check on"'; },
      'browser-links': (x) => { try { const u = new URL(x.trim()); if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === 'localhost')) return 'the browser check needs https: browsers make no keys on a page opened over http. Without it everything goes on as before'; st.links = u.origin; save(); return 'links in emails open ' + u.origin; } catch { return 'not an address'; } },
      // The way out when somebody cannot get at their mail: compare the code with them, on the phone.
      'browser-accept': (x) => { const [who, w0] = x.trim().split(/\s+/), w = String(w0 || '').toUpperCase().replace('-', ''), p = own(st.people, who || '') || Object.values(st.people).find((q) => q.email === String(who).toLowerCase());
        if (!p || !/^[0-9A-F]{6}$/.test(w)) return 'use: browser-accept <email address or user id> <code>'; const l = Object.keys(p.browsers).filter((k) => k.toUpperCase().startsWith(w)), r = (p.rejected || []).filter((k) => k.toUpperCase().startsWith(w));
        // Rejected, and gone from the short list: allowed to ask again.
        if (!l.length && r.length) { p.rejected = p.rejected.filter((k) => !r.includes(k)); save(); return 'that browser was rejected before. It may ask again now: open ScreenTinker in it, then repeat this'; }
        if (l.length !== 1) return l.length ? 'two browsers have that code' : 'this person has no browser with that code';
        approve(p, p.browsers[l[0]], 'you'); p.rejected = (p.rejected || []).filter((k) => k !== l[0]); dropTokens((t) => t.kid === l[0] && t.act !== 'reject'); save(); log('BROWSER accepted by hand ' + code(l[0])); return `accepted ${code(l[0])} for ${p.email}`; },
      'person-allow': (x) => { const [uid, org] = x.trim().split(/\s+/), p = own(st.people, uid); if (!p || !isId(org)) return 'use: person-allow <user id> <organization id>'; if (!p.orgs.includes(org)) p.orgs.push(org); p.refused = (p.refused || []).filter((o) => o !== org); save(); return `${p.email} may publish for ${org}`; },
      'person-email': (x) => { const [uid, to] = x.trim().split(/\s+/), p = own(st.people, uid); if (!p || !isMail(to)) return 'use: person-email <user id> <address>'; p.email = to.toLowerCase(); save(); return 'mail for this person goes to ' + p.email; },
      // Customers whose content comes in by itself (an API, a synced folder): they stay under the ordinary limit instead.
      'browser-auto': (x) => { const [org, off] = x.trim().split(/\s+/); if (!org) return st.auto.join('\n') || 'none'; st.auto = st.auto.filter((o) => o !== org); if (off !== 'off') st.auto.push(org); save(); log(`BROWSER AUTO ${org} ${off === 'off' ? 'off' : 'on'}`); return off === 'off' ? org + ' needs a browser again' : org + ' may add content without a browser, up to the ordinary limit'; },
      browsers: () => Object.entries(st.people).filter(([, p]) => Object.keys(p.browsers).length).map(([uid, p]) => `${p.email}  (${uid})\n` + Object.entries(p.browsers).map(([k, b]) => `   ${code(k)}  ${b.state.padEnd(8)} ${b.name}`).join('\n')).join('\n') || 'none',
      // For ops/signer/mail.sh: the first line is the number to give back once it was sent, the rest is the finished message.
      'outbox-mail': (x) => { const m = st.outbox[0]; if (!m) return 'none'; const from = isMail(x.trim()) ? x.trim() : 'screentinker@localhost';
        return [m.id, `From: ScreenTinker <${from}>`, `To: <${m.to}>`, `Subject: ${m.subject}`, `Date: ${new Date(now()).toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${m.id}@${from.split('@')[1]}>`, 'Auto-Submitted: auto-generated', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', ...Buffer.from(m.text + '\n').toString('base64').match(/.{1,76}/g)].join('\n'); },
      outbox: () => JSON.stringify(st.outbox[0] || null), 'outbox-done': (x) => { st.outbox = st.outbox.filter((m) => m.id !== x.trim()); save(); return 'ok'; },
    },
  };
};
/** What a passkey is asked to sign, so that one touch at sign-in also vouches for exactly this browser's key. */
exports.challenge = (nonce, pub) => c.createHash('sha256').update('st-browser-passkey/1\n' + String(nonce) + '\n' + String(pub)).digest('base64url');
/** The real passkey check. The address comes from the passkey we know, never from the server. */
exports.passkey = (verify) => async ({ key, response, challenge }) => { try {
  const said = JSON.parse(Buffer.from(response.response.clientDataJSON, 'base64url').toString()).origin, u = new URL(said);
  if (!(u.hostname === key.rp || u.hostname.endsWith('.' + key.rp)) || !(u.protocol === 'https:' || u.hostname === 'localhost')) return false;
  return (await verify({ response, expectedChallenge: challenge, expectedOrigin: said, expectedRPID: key.rp, requireUserVerification: true, credential: { id: key.id, publicKey: new Uint8Array(Buffer.from(key.pk, 'base64url')), counter: 0 } })).verified === true; } catch { return false; } };
