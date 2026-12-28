'use strict';
/*
 * Interactive slides (docs/interactive-slides.md): what happens when someone taps an element, and a
 * slide that waits while someone is using it.
 *
 * STORED (lib/slide-deck.js, in a slide's template; validated here, used by lib/slide-render.js):
 *   element.tap          { action: 'url', url }      open a web page over the slide, with a Back bar
 *                        { action: 'slide', slide }  show another slide of the same deck (its slide id)
 *                        { action: 'back' }          back to the slide the visitor started on
 *   template.interactive { idle_sec }                the slide waits while someone is using it, and
 *                                                    goes back to the start after idle_sec untouched
 *   template.links       { slideId: widgetId }       written by publish only: where 'slide' goes
 *
 * HOW IT PLAYS. The taps run inside the slide page (TAP_SCRIPT), so they work on every player that
 * lets a touch reach the slide. The WAIT is the interactive webpage mode (#473): a player that
 * declares playback.web_interactive(_framed) gets an interactive slide as an interactive webpage at
 * the slide's own address (ws/deviceSocket.js asInteractive), and holds it while it is touched, then
 * returns after the idle time, with no new player code. Other players show the slide as before; its
 * taps still work, it just does not hold the playlist.
 *
 * Every value is checked: a web address is http(s) only, at most 2000 characters, never javascript:
 * or data:. A slide id is the deck's own id shape. Nothing here is ever written into the page except
 * through escapeHtml in slide-render.js.
 */

const SLIDE_ID = /^[a-z0-9_-]{1,64}$/i;
const WIDGET_ID = /^[A-Za-z0-9-]{1,64}$/;
const ACTIONS = Object.freeze(['url', 'slide', 'back']);
const IDLE_DEFAULT = 30;
const IDLE_MIN = 15;
const IDLE_MAX = 3600;
/*
 * The Back bar over a web page opened from a slide, in the screen's language (its Screen language
 * setting, lib/sign-translate.js), so a visitor is not handed an English button. English otherwise.
 */
const BACK_LABELS = Object.freeze({
  en: 'Back', ar: 'رجوع', da: 'Tilbage', de: 'Zurück', es: 'Atrás', fr: 'Retour', hi: 'वापस', it: 'Indietro',
  ja: '戻る', nb: 'Tilbake', nl: 'Terug', pl: 'Wstecz', pt: 'Voltar', ru: 'Назад', zh: '返回',
});
function backLabel(lang) {
  const base = typeof lang === 'string' ? lang.toLowerCase().split('-')[0] : '';
  return BACK_LABELS[base] || BACK_LABELS.en;
}

function webUrl(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > 2000) return null;
  let u;
  try { u = new URL(s); } catch (_) { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  return u.toString();
}

/** A stored tap action, or null. */
function normalizeTap(src) {
  if (!src || typeof src !== 'object' || !ACTIONS.includes(src.action)) return null;
  if (src.action === 'url') { const url = webUrl(src.url); return url ? { action: 'url', url } : null; }
  if (src.action === 'slide') return typeof src.slide === 'string' && SLIDE_ID.test(src.slide) ? { action: 'slide', slide: src.slide } : null;
  return { action: 'back' };
}

/** The slide-level "wait while someone is using it", or null when off. */
function normalizeInteractive(src) {
  if (!src || typeof src !== 'object') return null;
  const n = Math.round(Number(src.idle_sec));
  return { idle_sec: Number.isFinite(n) ? Math.min(IDLE_MAX, Math.max(IDLE_MIN, n)) : IDLE_DEFAULT };
}

/*
 * QA devices-2: the idle time of the slide a visitor started on, carried to the pages it opens as
 * st_idle next to st_home, so a linked page with no Interactive setting of its own still goes home
 * (a layout zone, or any player that does not hold the slide, has nothing else that moves it).
 * Clamped like normalizeInteractive; null without a home or an idle time.
 */
function homeIdle(query) {
  if (!query || typeof query !== 'object') return null;
  const home = query.st_home, idle = query.st_idle;
  if (typeof home !== 'string' || !WIDGET_ID.test(home) || typeof idle !== 'string' || !/^\d{1,6}$/.test(idle)) return null;
  return normalizeInteractive({ idle_sec: Number(idle) }).idle_sec;
}

/*
 * QA devices-p5-2: a page opened by OK on the remote carries st_keys=1, so it puts the ring on its
 * first target (the tap script's restoreKeys). Only the exact value counts; the /render route turns
 * it into data-st-keys and the page reads that.
 */
function keysOpened(query) {
  return !!query && typeof query === 'object' && query.st_keys === '1';
}

/*
 * QA devices-p9-1: the page's own render address, written into it as data-st-addr, for a page that
 * is not loaded from that address. The Tizen slide cache mounts a held slide as an iframe srcdoc,
 * whose location is about:srcdoc, so the tap script had no widget id and no query: a page opened
 * from it got an empty st_home and no device, and its Back and idle return went nowhere. Only
 * string values are kept (the query parser can give arrays); null when the id is not a widget id.
 * The script reads location first, so a page loaded by URL behaves exactly as before.
 */
function pageAddr(widgetId, query) {
  if (typeof widgetId !== 'string' || !WIDGET_ID.test(widgetId)) return null;
  const parts = [];
  for (const [k, v] of Object.entries(query && typeof query === 'object' ? query : {})) {
    if (typeof v === 'string' && k.length <= 64 && v.length <= 256) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    if (parts.length >= 16) break;
  }
  return `/api/widgets/${widgetId}/render${parts.length ? `?${parts.join('&')}` : ''}`;
}

/** Publish's slide id -> widget id map, kept to valid pairs. */
function normalizeLinks(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) return null;
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(src)) {
    if (n >= 200) break;
    if (SLIDE_ID.test(k) && typeof v === 'string' && WIDGET_ID.test(v)) { out[k] = v; n++; }
  }
  return n ? out : null;
}

/** The slide ids a slide's elements tap to (publish writes links only for these). */
function slideTargets(elements) {
  const out = new Set();
  for (const e of elements || []) if (e && e.tap && e.tap.action === 'slide') out.add(e.tap.slide);
  return [...out];
}

/** The hosts a slide's taps open, for the interactive webpage allowlist. */
function tapHosts(elements) {
  const out = new Set();
  for (const e of elements || []) {
    if (e && e.tap && e.tap.action === 'url') { try { out.add(new URL(e.tap.url).hostname.toLowerCase()); } catch (_) { /* checked on save */ } }
  }
  return [...out];
}

/*
 * The page side. ES5 on purpose: old Tizen and webOS engines render slides. One listener on the
 * document; an element carries data-st-tap ('url' | 'slide' | 'back') and data-st-to (the address,
 * or the other slide's widget id). Moving between slides keeps the page's query (device, rev) and
 * carries st_home, the slide the visitor started on, so Back and the idle return know where home is,
 * and st_idle, home's idle time, so a page without its own keeps it (QA devices-2; the server also
 * renders it into data-st-idle, homeIdle above).
 * The idle return here is for players that do not hold the slide; one that does (the interactive
 * webpage mode) also returns on its own, to the same address.
 */
const TAP_SCRIPT = `<script>
(function(){
  var b=document.body, timer=null, overlay=null;
  /* QA devices-p9-1: a page mounted as a srcdoc (the Tizen slide cache) has about:srcdoc for an
     address, so its own render address comes from data-st-addr, which the server writes. A page
     loaded from its URL reads location, as before. */
  var RE=/\\/api\\/widgets\\/([^\\/?#]+)\\/render/, addr=b.getAttribute('data-st-addr')||'', here=RE.test(location.pathname), ai=addr.indexOf('?');
  var path=here?location.pathname:(ai>=0?addr.slice(0,ai):addr), srch=here?location.search:(ai>=0?addr.slice(ai):'');
  function q(){ var s=srch.replace(/^\\?/,''), o={}; if(!s) return o; s.split('&').forEach(function(p){ var i=p.indexOf('='); if(i>0) o[decodeURIComponent(p.slice(0,i))]=decodeURIComponent(p.slice(i+1)); }); return o; }
  var params=q(), self=(path.match(RE)||[])[1]||'', home=params.st_home||self;
  var own=Number(b.getAttribute('data-st-idle'))||0, carried=Number(params.st_idle)||0;
  var homeIdle=params.st_home?(carried>0?Math.min(3600,Math.max(15,Math.round(carried))):0):own, idle=own||homeIdle;
  function slideUrl(id, keys){ var p=q(); delete p.rev; delete p.st_keys; if(keys) p.st_keys='1'; if(id===home||!home){ delete p.st_home; delete p.st_idle; } else { p.st_home=home; if(homeIdle>0) p.st_idle=String(homeIdle); else delete p.st_idle; } var s=[]; for(var k in p) if(Object.prototype.hasOwnProperty.call(p,k)) s.push(encodeURIComponent(k)+'='+encodeURIComponent(p[k])); return '/api/widgets/'+encodeURIComponent(id)+'/render'+(s.length?'?'+s.join('&'):'')+location.hash; }
  function goHome(keys){ if(home&&home!==self) location.replace(slideUrl(home, keys)); else closeOverlay(); } // security-ok(url-sink): slideUrl is the fixed path /api/widgets/ plus encodeURIComponent of an id
  function arm(){ if(timer) clearTimeout(timer); if(idle>0&&(home!==self||overlay)) timer=setTimeout(function(){ goHome(false); }, idle*1000); }
  function closeOverlay(){ if(overlay&&overlay.parentNode) overlay.parentNode.removeChild(overlay); overlay=null; arm(); }
  function openUrl(u){
    if(!/^https?:\\/\\//i.test(u)) return;
    closeOverlay();
    overlay=document.createElement('div');
    overlay.setAttribute('style','position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483000;background:#000;display:flex;flex-direction:column');
    var bar=document.createElement('button'); bar.type='button'; bar.textContent='\\u2190 '+(b.getAttribute('data-st-back')||'Back');
    bar.setAttribute('style','flex:0 0 auto;font:600 22px sans-serif;padding:14px 22px;border:0;background:#222;color:#fff;text-align:left');
    bar.addEventListener('click', function(ev){ ev.stopPropagation(); closeOverlay(); });
    var f=document.createElement('iframe'); f.setAttribute('sandbox','allow-scripts allow-forms'); f.setAttribute('referrerpolicy','no-referrer'); f.src=u;
    f.setAttribute('style','flex:1 1 auto;border:0;width:100%;background:#fff');
    overlay.appendChild(bar); overlay.appendChild(f); b.appendChild(overlay); arm();
  }
  /* QA tv3-4: a page opened from the remote focuses its first target, so the next OK works
     without an arrow first. QA devices-p5-2: the mark that the keys opened it rides the page's
     address (st_keys=1, set only by OK on the remote), not session storage, which throws in the
     players' allow-scripts sandbox. The server checks it and renders data-st-keys (homeIdle's
     neighbour keysOpened); the idle return and a touch go without it. */
  function activate(el, byKey){
    var a=el.getAttribute('data-st-tap'), to=el.getAttribute('data-st-to')||'';
    if(a==='url') openUrl(to);
    else if(a==='slide'&&/^[A-Za-z0-9-]{1,64}$/.test(to)) location.href=slideUrl(to, byKey===true); // security-ok(url-sink): a fixed path plus an id held to [A-Za-z0-9-]{1,64}
    else if(a==='back') goHome(byKey===true);
  }
  function onTap(ev){
    arm();
    var el=ev.target; while(el&&el!==b&&!(el.getAttribute&&el.getAttribute('data-st-tap'))) el=el.parentNode;
    if(!el||el===b) return;
    if(ev.preventDefault) ev.preventDefault();
    activate(el);
  }
  /* A TV remote (QA tv2-6): the arrows move focus to the nearest tappable element that way, OK
     (Enter) opens the focused one. Keys come straight from the engine when the slide has focus, or
     from the player as {type:'st:key', keyCode} messages, since a player keeps focus for its own
     keys (Back, its menus). */
  function taps(){ var l=document.querySelectorAll('[data-st-tap]'), o=[]; for(var i=0;i<l.length;i++){ var r=l[i].getBoundingClientRect(); if(r.width>0&&r.height>0) o.push(l[i]); } return o; }
  function centre(el){ var r=el.getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 }; }
  /* The keyboard target is kept here as well as by real focus: newer Chrome ignores el.focus() inside a
     cross-origin sandboxed frame the user has not interacted with, so activeElement stayed on the body
     and the arrows lit the ring but never moved, and OK had nothing to open. st-kf marks the target
     and draws the ring whether or not real focus followed. */
  var kf=null;
  function focusEl(el){ if(b.className.indexOf('st-keys')<0) b.className=(b.className?b.className+' ':'')+'st-keys';
    if(kf&&kf!==el) kf.className=(' '+kf.className+' ').replace(' st-kf ',' ').replace(/^\\s+|\\s+$/g,'');
    kf=el; if((' '+el.className+' ').indexOf(' st-kf ')<0) el.className=(el.className?el.className+' ':'')+'st-kf';
    try{ el.focus(); }catch(e){} }
  function current(){ var a=document.activeElement; if(a&&a.getAttribute&&a.getAttribute('data-st-tap')) return a;
    return kf&&document.documentElement.contains(kf)?kf:null; }
  function nearest(from, dir, list){
    var c=centre(from), best=null, bestD=Infinity;
    for(var i=0;i<list.length;i++){
      if(list[i]===from) continue;
      var p=centre(list[i]), dx=p.x-c.x, dy=p.y-c.y, main, side;
      if(dir===37){ main=-dx; side=dy; } else if(dir===39){ main=dx; side=dy; } else if(dir===38){ main=-dy; side=dx; } else { main=dy; side=dx; }
      if(main<=1) continue;
      var d=main+2*Math.abs(side);
      if(d<bestD){ bestD=d; best=list[i]; }
    }
    return best;
  }
  /* QA devices-1: with slides in several zones the player gives the keys to ONE of them. An arrow
     with nothing more that way tells the player (st:key-edge), which moves key focus to the slide
     in that direction and tells this one (st:key-blur): its ring goes, and the first arrow when
     key focus comes back only shows it again. Unconsumed, so on Android the WebView's own focus
     moves to the next zone the same way. */
  var away=false;
  function edge(kc){ if(window.parent&&window.parent!==window){ try{ window.parent.postMessage({type:'st:key-edge', keyCode:kc}, '*'); }catch(e){} } return false; }
  function keyBlur(){ away=true; b.className=(' '+b.className+' ').replace(' st-keys ',' ').replace(/^\\s+|\\s+$/g,''); }
  function onKey(kc){
    if(overlay){ if(kc===13){ closeOverlay(); return true; } return false; }
    var list=taps(), cur=current();
    if(kc>=37&&kc<=40){
      if(!list.length) return edge(kc);
      arm();
      if(away||!cur){ away=false; focusEl(cur||list[0]); return true; }
      var n=nearest(cur, kc, list); if(n){ focusEl(n); return true; }
      return edge(kc);
    }
    if(!list.length) return false;
    /* OK with nothing focused yet (a fresh slide) opens the first target (QA tv3-4). */
    if(kc===13){ away=false; arm(); var t=cur||list[0]; if(!cur) focusEl(t); activate(t, true); return true; }
    return false;
  }
  function restoreKeys(){
    if(b.getAttribute('data-st-keys')!=='1'||current()) return;
    var list=taps(); if(list.length) focusEl(list[0]);
  }
  document.addEventListener('click', onTap, true);
  document.addEventListener('touchstart', arm, true);
  document.addEventListener('keydown', function(ev){ if(onKey(ev.keyCode)&&ev.preventDefault) ev.preventDefault(); }, true);
  /* QA devices-p5-1: a slide with no frame around it (Android shows each zone as its own WebView)
     gets no st:key-blur and its targets take real focus from the platform's own focus search, not
     from focusEl. So: losing window focus is the key-blur, and real focus landing on a target from
     the keys (not a finger) marks it and shows the ring, the one OK opens. */
  if(window.parent===window){
    var touchAt=0, touched=function(){ touchAt=new Date().getTime(); };
    document.addEventListener('touchstart', touched, true);
    document.addEventListener('mousedown', touched, true);
    window.addEventListener('blur', keyBlur);
    document.addEventListener('focusin', function(ev){ var t=ev.target;
      if(!t||!t.getAttribute||!t.getAttribute('data-st-tap')||overlay||new Date().getTime()-touchAt<1000) return;
      away=false; arm(); focusEl(t); }, true);
  }
  window.addEventListener('message', function(ev){ var d=ev.data; if(ev.source!==window.parent||!d) return; if(d.type==='st:key'&&typeof d.keyCode==='number') onKey(d.keyCode); else if(d.type==='st:key-blur') keyBlur(); });
  /* Tell a framing player how many targets this slide has, so key focus starts on one that has some. */
  function ready(){ restoreKeys(); if(window.parent&&window.parent!==window){ try{ window.parent.postMessage({type:'st:tap-ready', targets:taps().length}, '*'); }catch(e){} } }
  arm();
  if(document.readyState==='complete') ready(); else window.addEventListener('load', ready);
})();
</script>`;

module.exports = {
  ACTIONS, IDLE_DEFAULT, IDLE_MIN, IDLE_MAX, SLIDE_ID,
  BACK_LABELS, backLabel, webUrl, normalizeTap, normalizeInteractive, homeIdle, keysOpened, pageAddr, normalizeLinks, slideTargets, tapHosts, TAP_SCRIPT,
};
