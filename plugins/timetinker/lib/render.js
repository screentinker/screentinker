'use strict';

/*
 * Widget pages for screens. Rendered server-side (P8: synchronous, no network I/O), framed by every
 * player in a sandboxed iframe, and cached by players for up to a year when the URL is rev-pinned.
 *
 * So a rendered page carries ONLY things that are not secret and may go stale safely: the campaign
 * name, colors, reveal time, question wording, the QR target, and the display code. It carries NO
 * entry text. Entries arrive at run time from the fenced kiosk door
 * (/api/plugin-kiosk/timetinker/display), which answers only with what lib/feed.js allows, and are
 * drawn with textContent. When the server cannot be reached the page keeps what it last fetched (in
 * memory) or shows its fallback; the countdown keeps running from the baked reveal time.
 *
 * The inline script is ES5 (old Tizen and webOS engines run it): no const/let, arrows, template
 * literals or classes.
 */

const qr = require('./qr');

const KINDS = Object.freeze({
  'timetinker-countdown': 'countdown',
  'timetinker-participate': 'participate',
  'timetinker-reveal': 'reveal',
  'timetinker-then-now': 'then_now',
  'timetinker-leaderboard': 'leaderboard',
  'timetinker-memories': 'memories',
});

const COMMON_FIELDS = [
  { name: 'display_code', type: 'text', label: 'Display code (TimeTinker > Campaign > Screens)', required: true, placeholder: 'ttd_...' },
  { name: 'title', type: 'text', label: 'Headline (blank: the campaign name)' },
  { name: 'accent', type: 'color', label: 'Accent (blank: campaign colors)' },
  { name: 'background', type: 'color', label: 'Background (blank: campaign colors)' },
  { name: 'text_color', type: 'color', label: 'Text (blank: campaign colors)' },
  { name: 'reduced_motion', type: 'checkbox', label: 'Reduce motion (no fades or slides)', default: false },
];

const WIDGETS = Object.freeze([
  { type: 'timetinker-countdown', label: 'TimeTinker: countdown', icon: '⏳', fields: [...COMMON_FIELDS,
    { name: 'show_seconds', type: 'checkbox', label: 'Show seconds', default: true }] },
  { type: 'timetinker-participate', label: 'TimeTinker: scan to take part', icon: '📱', fields: [...COMMON_FIELDS,
    { name: 'interval', type: 'number', label: 'Seconds per question', default: 8 },
    { name: 'show_stats', type: 'checkbox', label: 'Show how many have taken part', default: true }] },
  { type: 'timetinker-reveal', label: 'TimeTinker: reveal', icon: '🔓', fields: [...COMMON_FIELDS,
    { name: 'interval', type: 'number', label: 'Seconds per entry', default: 10 }] },
  { type: 'timetinker-then-now', label: 'TimeTinker: then and now', icon: '🔮', fields: [...COMMON_FIELDS,
    { name: 'interval', type: 'number', label: 'Seconds per prediction', default: 12 }] },
  { type: 'timetinker-leaderboard', label: 'TimeTinker: leaderboard', icon: '🏆', fields: [...COMMON_FIELDS,
    { name: 'rows', type: 'number', label: 'Rows', default: 8 }] },
  { type: 'timetinker-memories', label: 'TimeTinker: memories', icon: '📜', fields: [...COMMON_FIELDS,
    { name: 'more_codes', type: 'textarea', label: 'More display codes, one per line (older campaigns)' },
    { name: 'interval', type: 'number', label: 'Seconds per memory', default: 10 }] },
]);

/* JSON that is safe inside <script>: no closing tag, no HTML comment opener, no line separators. */
function scriptJson(v) {
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const pickColor = (a, b) => (typeof a === 'string' && COLOR_RE.test(a) ? a : b);
function clampInt(v, min, max, d) { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : d; }

const THEME_FONT = {
  terminal: "'DejaVu Sans Mono','Courier New',monospace",
  classic: "system-ui,-apple-system,'Segoe UI',Roboto,Ubuntu,sans-serif",
  festive: "Georgia,'Times New Roman',serif",
  gold: "Georgia,'Times New Roman',serif",
  romance: "Georgia,'Times New Roman',serif",
  warm: "system-ui,-apple-system,'Segoe UI',Roboto,Ubuntu,sans-serif",
};

function page({ title, css, body, cfg, esc }) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="st-widget" content="timetinker"><meta name="referrer" content="no-referrer">'
    + `<title>${esc(title)}</title><style>${css}</style></head><body>${body}`
    + `<script>var TT=${scriptJson(cfg)};</script><script>${CLIENT}</script></body></html>`;
}

function baseCss(c) {
  return `*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden}
body{background:${c.background};color:${c.text};font-family:${c.font};font-size:3.2vmin;line-height:1.3;-webkit-font-smoothing:antialiased}
#tt{position:absolute;top:0;left:0;right:0;bottom:0;display:flex;flex-direction:column;padding:5vmin 6vmin}
.hd{display:flex;align-items:center;justify-content:space-between;gap:2vmin}
.title{font-size:5vmin;font-weight:700;letter-spacing:.02em;color:${c.accent}}
.badge{font-size:2.2vmin;border:.3vmin solid ${c.accent};color:${c.accent};border-radius:1vmin;padding:.4vmin 1.4vmin;text-transform:uppercase;letter-spacing:.1em}
.main{flex:1;display:flex;flex-direction:column;justify-content:center;min-height:0}
.muted{opacity:.72}.small{font-size:2.4vmin}
.big{font-size:8vmin;font-weight:700}
.card{opacity:1;transition:opacity .6s ease}.card.out{opacity:0}
.q{font-size:3.4vmin;color:${c.accent};margin-bottom:2vmin;text-transform:uppercase;letter-spacing:.06em}
.txt{font-size:6vmin;font-weight:600;white-space:pre-wrap;word-wrap:break-word;overflow:hidden;max-height:58vh}
.by{margin-top:2.5vmin;font-size:3vmin;opacity:.8}
.foot{display:flex;justify-content:space-between;font-size:2.2vmin;opacity:.6;margin-top:2vmin}
.cd{display:flex;gap:3vmin;justify-content:center;flex-wrap:wrap}
.cd div{text-align:center;min-width:16vmin}.cd b{display:block;font-size:14vmin;line-height:1;font-variant-numeric:tabular-nums;color:${c.accent}}
.cd span{font-size:2.6vmin;text-transform:uppercase;letter-spacing:.15em;opacity:.75}
.cdate{text-align:center;margin-top:2vmin}
.qr{background:#fff;padding:1.5vmin;border-radius:1.5vmin;width:38vmin;height:38vmin;flex:none}.qr svg{width:100%;height:100%;display:block}
.part{display:flex;gap:5vmin;align-items:center}
.cols{display:flex;gap:4vmin;align-items:stretch}.cols>div{flex:1;min-width:0}
.lbl{font-size:2.6vmin;letter-spacing:.2em;text-transform:uppercase;color:${c.accent};margin-bottom:1.5vmin}
.lb{list-style:none;margin:0;padding:0}.lb li{display:flex;gap:2vmin;align-items:center;margin:1.2vmin 0;font-size:3vmin}
.lb .r{width:5vmin;text-align:right;color:${c.accent};font-weight:700}.lb .t{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb .bar{height:1.4vmin;background:${c.accent};border-radius:1vmin;min-width:1vmin}
.terminal .txt:before{content:'> ';color:${c.accent}}
@media (orientation:portrait){.part,.cols{flex-direction:column}.qr{width:46vmin;height:46vmin}.txt{font-size:6.5vmin;max-height:50vh}.cd div{min-width:20vmin}}
@media (prefers-reduced-motion:reduce){.card{transition:none}}
.still .card{transition:none}`;
}

/*
 * The one client script, ES5. Polls the feed (simple GET, no custom headers, so no CORS preflight
 * from the player's opaque origin), corrects for the screen's clock with server_now, and redraws.
 */
const CLIENT = `(function(){
var D=document,root=D.getElementById('tt'),main=D.getElementById('main'),foot=D.getElementById('foot');
var state={feed:null,feeds:{},offset:0,idx:0,timer:null,lastOk:0};
if(TT.still){D.body.className+=' still';}
function now(){return new Date().getTime()+state.offset;}
function el(tag,cls,text){var e=D.createElement(tag);if(cls)e.className=cls;if(text!==undefined&&text!==null)e.appendChild(D.createTextNode(String(text)));return e;}
function clear(n){while(n&&n.firstChild)n.removeChild(n.firstChild);}
function fmtDate(ms){try{return new Date(ms).toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric',timeZone:TT.tz});}catch(e){return new Date(ms).toDateString();}}
function origin(){if(TT.origin)return TT.origin;try{var o=location.origin;if(o&&/^https?:/.test(o))return o;}catch(e){}return '';}
function setFoot(t){if(foot){clear(foot);foot.appendChild(el('span','',t));}}
function poll(code,done){var o=origin();if(!o){done(null);return;}
var x;try{x=new XMLHttpRequest();x.open('GET',o+'/api/plugin-kiosk/timetinker/display?kind='+encodeURIComponent(TT.kind)+'&k='+encodeURIComponent(code));x.timeout=15000;}catch(e){done(null);return;}
x.onreadystatechange=function(){if(x.readyState!==4)return;if(x.status===200){try{done(JSON.parse(x.responseText));}catch(e){done(null);}}else{done(null);}};
try{x.send();}catch(e){done(null);}}
function nextPollMs(){var f=state.feed;if(f&&!f.revealed&&f.campaign&&f.campaign.reveal_at&&f.campaign.reveal_at-now()<120000)return 5000;return TT.pollMs;}
function refresh(){var codes=[TT.code].concat(TT.more||[]);var pending=codes.length;var got=0;
for(var i=0;i<codes.length;i++){(function(code,first){poll(code,function(f){if(f&&f.v===1){got++;state.feeds[code]=f;if(first){state.feed=f;var off=f.server_now-new Date().getTime();if(Math.abs(off)>1500)state.offset=off;else state.offset=0;}}
pending--;if(pending===0){if(got)state.lastOk=new Date().getTime();draw();setTimeout(refresh,nextPollMs());}});})(codes[i],i===0);}}
function camp(){return (state.feed&&state.feed.campaign)||TT.campaign;}
function revealed(){return !!(state.feed&&state.feed.revealed);}
function countdownParts(){var c=camp();if(!c||!c.reveal_at)return null;var ms=c.reveal_at-now();if(ms<0)ms=0;
var s=Math.floor(ms/1000);return {d:Math.floor(s/86400),h:Math.floor(s%86400/3600),m:Math.floor(s%3600/60),s:s%60,done:ms===0};}
function pad(n){return n<10?'0'+n:''+n;}
function drawCountdown(target){var p=countdownParts();clear(target);
if(!p){target.appendChild(el('div','big',TT.s.noDate));return;}
if(p.done){target.appendChild(el('div','big',revealed()?TT.s.opened:TT.s.opening));return;}
var row=el('div','cd');var units=[[p.d,TT.s.days],[pad(p.h),TT.s.hours],[pad(p.m),TT.s.minutes]];if(TT.showSeconds)units.push([pad(p.s),TT.s.seconds]);
for(var i=0;i<units.length;i++){var b=el('div');b.appendChild(el('b','',units[i][0]));b.appendChild(el('span','',units[i][1]));row.appendChild(b);}
target.appendChild(row);target.appendChild(el('div','muted small cdate',TT.s.revealOn+' '+fmtDate(camp().reveal_at)));}
function entries(){if(TT.kind==='memories'){var all=[];var codes=[TT.code].concat(TT.more||[]);for(var i=0;i<codes.length;i++){var f=state.feeds[codes[i]];if(f&&f.revealed&&f.entries){for(var j=0;j<f.entries.length;j++){var e=f.entries[j];all.push({q:e.question,text:e.text,by:e.by,at:e.at,from:f.campaign.name});}}}return all;}
var f2=state.feed;if(!f2||!f2.revealed)return [];if(TT.kind==='then_now')return f2.then_now||[];return f2.entries||[];}
function show(node){var card=main.firstChild;if(card&&!TT.still){card.className+=' out';setTimeout(function(){clear(main);main.appendChild(node);},600);}else{clear(main);main.appendChild(node);}}
function cardFor(e){var c=el('div','card');
if(TT.kind==='then_now'){c.appendChild(el('div','q',e.question));var cols=el('div','cols');var a=el('div');a.appendChild(el('div','lbl',TT.s.then+' \\u00b7 '+fmtDate(e.predicted_at)));a.appendChild(el('div','txt',e.prediction));if(e.by)a.appendChild(el('div','by','\\u2014 '+e.by));
var b=el('div');b.appendChild(el('div','lbl',TT.s.now));b.appendChild(el('div','txt',e.outcome));if(e.verdict)b.appendChild(el('div','by',TT.s.verdict+': '+(TT.s['v_'+e.verdict]||e.verdict)));
cols.appendChild(a);cols.appendChild(b);c.appendChild(cols);return c;}
c.appendChild(el('div','q',e.q||e.question||''));c.appendChild(el('div','txt',e.text));
var by=[];if(e.by)by.push('\\u2014 '+e.by);if(e.from&&TT.kind==='memories')by.push(e.from);if(e.at)by.push(fmtDate(e.at));if(by.length)c.appendChild(el('div','by',by.join(' \\u00b7 ')));return c;}
function fallback(){var c=el('div','card');
if(revealed()||TT.kind==='memories'){c.appendChild(el('div','big',TT.kind==='then_now'?TT.s.noOutcomes:TT.s.noEntries));}
else{c.appendChild(el('div','q',TT.s.sealedUntil));drawCountdown(c);}return c;}
function cycle(){var list=entries();if(!list.length){if(!main.firstChild||main.firstChild.getAttribute('data-fb')!=='1'){var fb=fallback();fb.setAttribute('data-fb','1');clear(main);main.appendChild(fb);}else if(!revealed()&&TT.kind!=='memories'){var fb2=fallback();fb2.setAttribute('data-fb','1');clear(main);main.appendChild(fb2);}return;}
state.idx=state.idx%list.length;show(cardFor(list[state.idx]));state.idx++;}
function drawLeaderboard(){clear(main);var f=state.feed;var rows=(f&&f.revealed&&f.leaderboard)||[];
if(!rows.length){main.appendChild(fallback());return;}var max=0;for(var i=0;i<rows.length;i++)if(rows[i].score>max)max=rows[i].score;
var ul=el('ul','lb');for(var j=0;j<rows.length&&j<TT.rows;j++){var r=rows[j];var li=el('li');li.appendChild(el('span','r','#'+r.rank));
var t=el('span','t',r.prediction+(r.by?' \\u2014 '+r.by:''));li.appendChild(t);var bar=el('span','bar');bar.style.width=Math.max(1,Math.round(24*r.score/(max||1)))+'vmin';li.appendChild(bar);
li.appendChild(el('span','small',r.votes.correct+' '+TT.s.correct));ul.appendChild(li);}
main.appendChild(ul);main.appendChild(el('div','muted small',TT.s.showOfHands));}
var qi=0;
function drawParticipate(){var f=state.feed;var qs=(f&&f.questions)||TT.questions||[];var q=D.getElementById('pq');var st=D.getElementById('pst');var cl=D.getElementById('pcl');
if(q&&qs.length){q.textContent=qs[qi%qs.length].text;}
if(st){var n=f&&f.stats?f.stats.entries:null;st.textContent=TT.showStats&&n!==null?(n+' '+TT.s.taken):'';}
if(cl){var acc=f?f.accepting:TT.accepting;cl.textContent=acc?'':TT.s.closed;}}
function draw(){var t=D.getElementById('ttl');if(t&&!TT.titleFixed){var c=camp();if(c&&c.name)t.textContent=c.name;}
if(TT.kind==='countdown'){drawCountdown(main);}
else if(TT.kind==='leaderboard'){drawLeaderboard();}
else if(TT.kind==='participate'){drawParticipate();}
var age=state.lastOk?Math.round((new Date().getTime()-state.lastOk)/60000):null;
setFoot(state.lastOk?(age>2?TT.s.offline:''):(TT.origin||origin()?'':TT.s.noServer));}
if(TT.kind==='countdown'){setInterval(function(){drawCountdown(main);},1000);}
if(TT.kind==='participate'){setInterval(function(){qi++;drawParticipate();},TT.interval*1000);}
if(TT.kind==='reveal'||TT.kind==='then_now'||TT.kind==='memories'){setInterval(cycle,TT.interval*1000);setTimeout(cycle,50);}
draw();refresh();
})();`;

const STRINGS = Object.freeze({
  days: 'days', hours: 'hours', minutes: 'minutes', seconds: 'seconds',
  revealOn: 'Opens', opening: 'Opening now', opened: 'Revealed!', noDate: 'Reveal date to be announced',
  sealedUntil: 'Sealed until the reveal', noEntries: 'Nothing to show yet', noOutcomes: 'Outcomes are coming',
  then: 'Then', now: 'Now', verdict: 'Verdict',
  v_correct: 'Correct', v_incorrect: 'Incorrect', v_partial: 'Partially correct', v_technically: 'Technically correct', v_too_early: 'Too early to tell',
  correct: 'say correct', showOfHands: 'Audience votes, a show of hands: not a verified count.',
  taken: 'messages sealed so far', closed: 'Submissions are closed', scan: 'Scan to send a message to the future',
  offline: 'Offline: showing the last update', noServer: '', demo: 'Demo', notConfigured: 'TimeTinker: paste a display code from TimeTinker into this widget.',
});

/*
 * render(type, config, ctx, svc) -> HTML. A display code from another workspace, a rotated code, or
 * none at all renders the "not configured" page: never another workspace's campaign.
 */
function renderWidget(type, config, ctx, svc) {
  const esc = ctx.escapeHtml;
  const kind = KINDS[type];
  const cfg = config || {};
  const code = typeof cfg.display_code === 'string' ? cfg.display_code.trim() : '';
  const c = code ? svc.campaignForCode(code, 'display') : null;
  if (!c || !ctx.workspaceId || c.workspace_id !== ctx.workspaceId) {
    const colors = { background: '#0b1220', text: '#f5f7ff', accent: '#4f7cff', font: THEME_FONT.classic };
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="st-widget" content="timetinker"><style>'
      + baseCss(colors) + `</style></head><body><div id="tt"><div class="main"><div class="muted">${esc(STRINGS.notConfigured)}</div></div></div></body></html>`;
  }
  const b = c.brandingObj || {};
  const colors = {
    accent: pickColor(cfg.accent, pickColor(b.accent, '#4f7cff')),
    background: pickColor(cfg.background, pickColor(b.background, '#0b1220')),
    text: pickColor(cfg.text_color, pickColor(b.text, '#f5f7ff')),
    font: THEME_FONT[b.theme] || THEME_FONT.classic,
  };
  const title = typeof cfg.title === 'string' && cfg.title.trim() ? cfg.title.trim().slice(0, 120) : c.name;
  const more = kind === 'memories' && typeof cfg.more_codes === 'string'
    ? cfg.more_codes.split(/\s+/).map((s) => s.trim()).filter((s) => {
      const other = s && svc.campaignForCode(s, 'display');
      return other && other.workspace_id === ctx.workspaceId;
    }).slice(0, 5) : [];
  const codes = svc.campaignCodes(c.workspace_id, c.id);
  const questions = svc.db.prepare('SELECT text, kind FROM questions WHERE campaign_id = ? AND active = 1 ORDER BY position, created_at').all(c.id);
  const tcfg = {
    kind,
    code,
    more,
    origin: c.base_url || '',
    tz: c.timezone,
    still: !!cfg.reduced_motion,
    titleFixed: !!(typeof cfg.title === 'string' && cfg.title.trim()),
    showSeconds: cfg.show_seconds !== false,
    showStats: cfg.show_stats !== false,
    interval: clampInt(cfg.interval, 3, 120, kind === 'participate' ? 8 : 10),
    rows: clampInt(cfg.rows, 3, 20, 8),
    pollMs: 30000,
    accepting: c.status === 'collecting',
    campaign: { name: c.name, reveal_at: c.reveal_at, demo: !!c.demo },
    questions,
    s: STRINGS,
  };
  let body;
  const head = `<div class="hd"><div class="title" id="ttl">${esc(title)}</div>${c.demo ? `<div class="badge">${esc(STRINGS.demo)}</div>` : ''}</div>`;
  if (kind === 'participate') {
    const svgMarkup = codes.submit_url ? qr.svg(codes.submit_url) : '';
    body = `<div id="tt" class="${esc(b.theme || 'classic')}">${head}<div class="main"><div class="part">`
      + (svgMarkup ? `<div class="qr">${svgMarkup}</div>` : '')
      + `<div><div class="q">${esc(STRINGS.scan)}</div><div class="txt" id="pq">${esc(questions[0] ? questions[0].text : '')}</div>`
      + `<div class="by" id="pst"></div><div class="by" id="pcl"></div>`
      + (svgMarkup ? '' : `<div class="small muted">${esc(codes.submit_url || '')}</div>`)
      + `</div></div></div><div class="foot" id="foot"></div></div>`;
  } else {
    body = `<div id="tt" class="${esc(b.theme || 'classic')}">${head}<div class="main" id="main"></div><div class="foot" id="foot"></div></div>`;
  }
  return page({ title, css: baseCss(colors), body, cfg: tcfg, esc });
}

module.exports = { WIDGETS, KINDS, renderWidget, scriptJson, CLIENT, STRINGS };
