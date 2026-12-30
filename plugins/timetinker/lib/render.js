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

const fs = require('fs');
const path = require('path');

/*
 * The Christmas snow globe (festive theme): lib/letter.css with lib/globe.jpg inside it as a data:
 * URL, so a screen shows it offline from its cached page. Read once. A missing or damaged file
 * leaves the festive campaign in its own colours, never a broken widget.
 */
let LETTER = null;
function letterStyle() {
  if (LETTER !== null) return LETTER;
  try {
    const css = fs.readFileSync(path.join(__dirname, 'letter.css'), 'utf8');
    const jpg = fs.readFileSync(path.join(__dirname, 'globe.jpg'));
    if (jpg.length < 4 || jpg[0] !== 0xff || jpg[1] !== 0xd8 || jpg[2] !== 0xff) throw new Error('globe.jpg is not a JPEG');
    if (css.indexOf('GLOBE') < 0) throw new Error('letter.css has no GLOBE placeholder');
    LETTER = css.replace('GLOBE', jpg.toString('base64'));
  } catch (e) {
    console.warn('[timetinker] snow globe artwork unavailable, using the campaign colors:', e.message);
    LETTER = '';
  }
  return LETTER;
}

const COMMON_FIELDS = [
  { name: 'display_code', type: 'text', label: 'Display code (TimeTinker > Campaign > Screens)', required: true, placeholder: 'ttd_...' },
  { name: 'globe', type: 'checkbox', label: 'Christmas snow globe artwork (Christmas campaigns, festive theme)', default: true },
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
    // security-ok(server-html-interp): title escaped; css built only from validated #rrggbb colors and a fixed font map; body built from escaped values
    + `<title>${esc(title)}</title><style>${css}</style></head><body>${body}`
    // security-ok(server-html-interp): cfg serialised with scriptJson (escapes < > & U+2028/9); CLIENT is a constant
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

const { CLIENT } = require('./widget-client');
const feed = require('./feed');

const STRINGS = Object.freeze({
  days: 'days', hours: 'hours', minutes: 'minutes', seconds: 'seconds',
  revealOn: 'Opens', opening: 'Opening now', opened: 'Revealed!', noDate: 'Reveal date to be announced',
  sealedUntil: 'Sealed until the reveal', noEntries: 'Nothing to show yet', noOutcomes: 'Outcomes are coming',
  then: 'Then', now: 'Now', verdict: 'Verdict',
  v_correct: 'Correct', v_incorrect: 'Incorrect', v_partial: 'Partially correct', v_technically: 'Technically correct', v_too_early: 'Too early to tell',
  correct: 'say correct', showOfHands: 'Audience votes, a show of hands: not a verified count.',
  taken: 'messages sealed so far', taken1: 'message sealed so far', closed: 'Submissions are closed', scan: 'Scan to send a message to the future',
  offline: 'Offline: showing the last update', noServer: '', demo: 'Demo', notConfigured: 'TimeTinker: paste a display code from TimeTinker into this widget.',
  unavailable: 'This display is not available right now.', noMemories: 'Memories will appear here', noEntriesHelp: 'Nothing was shared publicly in this capsule.',
  noVotes: 'No votes yet', loading: 'Loading...', notOpen: 'Opens soon', offlineEmpty: 'Waiting for the server...',
});

/*
 * render(type, config, ctx, svc) -> HTML. A display code from another workspace, a rotated code, or
 * none at all renders the "not configured" page: never another workspace's campaign.
 */
function renderWidget(type, config, ctx, svc, opts = {}) {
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
  const globe = b.theme === 'festive' && cfg.globe !== false && cfg.globe !== 'false' && !!letterStyle();
  if (globe) {
    // Warm ivory and gold over the globe; a widget's own accent and text colors still win.
    colors.accent = pickColor(cfg.accent, '#ffd28b');
    colors.text = pickColor(cfg.text_color, '#fff4de');
  }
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
    pollMs: clampInt(opts.pollMs, 100, 600000, 30000),
    pageSize: clampInt(opts.pageSize, 1, 100, 25),
    intervalMs: opts.intervalMs ? clampInt(opts.intervalMs, 50, 600000, 10000) : clampInt(cfg.interval, 3, 120, kind === 'participate' ? 8 : 10) * 1000,
    timeoutMs: clampInt(opts.timeoutMs, 100, 60000, 15000),
    accepting: c.status === 'collecting',
    campaign: feed.publicCampaign(c, ctx.now instanceof Date ? ctx.now.getTime() : Date.now()),
    questions,
    s: STRINGS,
  };
  let body, qrCss = '';
  const head = `<div class="hd"><div class="title" id="ttl">${esc(title)}</div>${c.demo ? `<div class="badge">${esc(STRINGS.demo)}</div>` : ''}</div>`;
  if (kind === 'participate') {
    const svgMarkup = codes.submit_url ? qr.svg(codes.submit_url) : '';
    qrCss = qr.minBox(svgMarkup, '3vmin');   // .qr pads 1.5vmin on each side, 1vmin over the globe
    body = `<div id="tt" class="${esc(b.theme || 'classic')}">${head}<div class="main"><div class="part">`
      // security-ok(server-html-interp): svgMarkup is lib/qr.js output: numbers and validated colors only
      + (svgMarkup ? `<div class="qr" id="qr">${svgMarkup}</div>` : '')
      + `<div><div class="q" id="scanPrompt">${esc(STRINGS.scan)}</div><div class="txt" id="pq">${esc(questions[0] ? questions[0].text : '')}</div>`
      + `<div class="by" id="pst"></div><div class="by" id="pcl"></div><div class="main" id="main" hidden></div>`
      + (svgMarkup ? '' : `<div id="submitFallback" class="small muted">${esc(codes.submit_url || '')}</div>`)
      + `</div></div></div><div class="foot" id="foot"></div></div>`;
  } else {
    body = `<div id="tt" class="${esc(b.theme || 'classic')}">${head}<div class="main" id="main"></div><div class="foot" id="foot"></div></div>`;
  }
  if (globe && !tcfg.still) body += DUST;
  const extra = globe ? letterStyle() + (tcfg.still ? ' .festive .card:not(.state){animation:none}' : '') : '';
  return page({ title, css: baseCss(colors) + extra + qrCss, body, cfg: tcfg, esc });
}

// Golden dust drifting past the globe: fixed, decorative, hidden from assistive technology.
const DUST = Array.from({ length: 26 }, (_, i) => `<i aria-hidden="true" class="dust" style="animation-delay:-${(i * 0.81).toFixed(2)}s;animation-duration:${6 + (i % 6)}s;margin-top:${((i * 17) % 11) - 5}vh"></i>`).join('');

module.exports = { WIDGETS, KINDS, renderWidget, scriptJson, CLIENT, STRINGS };
