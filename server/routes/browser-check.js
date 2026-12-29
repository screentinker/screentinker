'use strict';
/*
 * The browser check (signer/browsers.js, ops/signer/README.md): new material is signed for screens only when a browser of one of the
 * customer's own people signed for it. This server only carries the messages; the signer decides. Without a signer: { mode: 'off' }.
 *
 *   POST /hello     a signed-in browser introduces its key
 *   POST /missing   of what this person just touched, what does the signer not know yet?
 *   POST /proof     the browser's signature for those things (or for a new passkey)
 *   GET  /confirm   where the links in the signer's emails land; changes nothing (mail filters open links)
 *   POST /confirm   the button on that page
 */
const express = require('express'), crypto = require('crypto');
const { db } = require('../db/database'), { requireAuth } = require('../middleware/auth'), signing = require('../lib/content-signing');
const router = express.Router();
const on = () => !!process.env.SIGNER_SOCKET;
const fail = (res, e) => { const refused = /^refused|^bad request|^the browser check/.test(e.message); if (!refused) console.warn('[signing] browser check: ' + e.message);
  res.status(refused ? 409 : 503).json({ error: refused ? e.message : 'The signer does not answer right now. Try again in a minute.', code: refused ? 'browser_refused' : 'signer_down' }); };
const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

router.post('/hello', requireAuth, async (req, res) => {
  if (!on() || String(req.user.id).includes(':')) return res.json({ mode: 'off' });
  try { res.json(await signing.browserHello(req.user, { pub: text(req.body?.pub, 400), sig: text(req.body?.sig, 200), agent: text(req.body?.agent, 80), again: req.body?.again === true })); } catch (e) { fail(res, e); }
});

/** The customer of the workspace this session is in, if this person belongs to it. */
function orgOf(req) { const w = req.jwtWorkspaceId && db.prepare('SELECT organization_id o FROM workspaces WHERE id = ?').get(req.jwtWorkspaceId); return w && w.o && signing.orgsOf(req.user.id).includes(w.o) ? w.o : null; }

router.post('/missing', requireAuth, async (req, res) => {
  if (!on()) return res.json({ things: [] });
  const org = orgOf(req), ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).filter((x) => typeof x === 'string' && x.length <= 64).slice(0, 500);
  if (!org || !ids.length) return res.json({ things: [] });
  try { res.json({ org, ...(await signing.missingFor(org, ids, req)) }); } catch (e) { fail(res, e); }
});

router.post('/proof', requireAuth, async (req, res) => {
  if (!on()) return res.status(409).json({ error: 'No signer here.' });
  const m = text(req.body?.m, 1e6), sig = text(req.body?.sig, 200); let o; try { o = JSON.parse(m); } catch { return res.status(400).json({ error: 'bad request' }); }
  if (!o || o.user !== req.user.id) return res.status(400).json({ error: 'bad request' });
  if (!o.passkey && o.gone === undefined && !o.key && o.goneKey === undefined && !signing.wasShown(req.user.id, o.org, o.things)) return res.status(409).json({ error: 'refused, ask again what is new' });
  try { const r = await signing.browserProof(m, sig); res.json(r); if (o.org) signing.retryHeld(req.app.get('io'), String(o.org)); } catch (e) { fail(res, e); }
});

/*
 * ⚠️ The link's secret stands after the #, which a browser never sends: opening the link tells this server nothing. Only the button
 * sends it, and only the one that was chosen, so a hacked server cannot turn "reject" into "accept".
 */
// security-ok(server-html-interp): nonce is our own random base64, nothing from a request is put in the page
const PAGE = (nonce) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Browser approval | ScreenTinker</title>
<style nonce="${nonce}">body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#111827;color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:16px;box-sizing:border-box}.card{background:#1e293b;border:1px solid #334155;border-radius:14px;padding:32px;max-width:520px;width:100%}h1{font-size:22px;margin:0 0 12px}p{line-height:1.5;color:#cbd5e1}button{margin-top:12px;padding:12px 20px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-size:16px;cursor:pointer}button.no{background:#dc2626}button:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}button[hidden]{display:none}</style></head>
<body><main class="card"><h1 id="h">Browser approval</h1><p id="p" role="status">This link is not complete. Open it again from the email.</p><button id="b" type="button" hidden></button></main>
<script nonce="${nonce}">(function(){var T={add:['Add this browser?','It can then put new content on your screens. The browsers you already use keep working.','Add this browser'],'new':['Use only this browser?','Every other browser you approved before has to be approved again before it can put new content on your screens.','Use only this browser'],reject:['Reject this browser?','It cannot put new content on your screens. If you did not sign in yourself, change your password too.','Reject it'],join:['Let this person publish?','They can then put new content on your organization\\'s screens.','Yes, let them'],nopass:['Remove this passkey?','It can then no longer approve browsers. If you did not add it yourself, change your password too.','Remove it'],nokey:['Remove this API key?','It can then no longer put new content on your screens. If you did not create it yourself, change your password too.','Remove it'],nojoin:['Keep this person out?','They cannot put new content on your screens.','No, keep them out']},
D={add:'Done. This browser can publish now. You can close this page.','new':'Done. Only this browser can publish now. You can close this page.',reject:'Rejected. If you did not sign in yourself, change your password now.',join:'Done. They can publish now.',nopass:'Removed. If you did not add it yourself, change your password now.',nokey:'Removed. Delete it under API keys in the settings as well. If you did not create it yourself, change your password now.',nojoin:'Done. They cannot publish.'};
var m=/^#(add|new|reject|join|nojoin|nopass|nokey)\\.([A-Za-z0-9_-]{20,80})$/.exec(location.hash),h=document.getElementById('h'),p=document.getElementById('p'),b=document.getElementById('b');if(!m)return;try{history.replaceState(null,'',location.pathname)}catch(e){}
var t=T[m[1]];h.textContent=t[0];p.textContent=t[1];b.textContent=t[2];if(m[1]==='reject'||m[1]==='nojoin'||m[1]==='nopass'||m[1]==='nokey')b.className='no';b.hidden=false;
b.onclick=function(){b.disabled=true;fetch('/api/auth/browser-check/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:m[2]})}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'');h.textContent=t[0].replace('?','');p.textContent=D[j.did]||'Done.';b.hidden=true})}).catch(function(e){b.disabled=false;p.textContent=/used already|too old/.test(e.message)?'This link was used already or is too old. Sign in again to get a new email.':'That did not work. Try again in a minute.'})}})();</script></body></html>`;
router.get('/confirm', (req, res) => { const nonce = crypto.randomBytes(16).toString('base64');
  res.set({ 'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.type('html').send(PAGE(nonce)); });
router.post('/confirm', async (req, res) => {
  if (!on()) return res.status(409).json({ error: 'No signer here.' });
  try { res.json(await signing.browserPress(text(req.body?.token, 200))); } catch (e) { fail(res, e); }
});
module.exports = router;
