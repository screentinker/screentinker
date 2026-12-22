'use strict';

/*
 * Widget pages for screens: rendered server-side (P8: synchronous, no network I/O), framed by
 * players in a sandboxed iframe, and cached by players for up to a year when the URL is rev-pinned.
 *
 * So a rendered page carries ONLY what may safely go stale: the experience's settings (theme,
 * dates, schedule, household name), the pack's own content (strings, greetings, the demo's
 * fictional family) and the display code. It carries NO personal names and NO guest content:
 * first names, roulette names, Secret Santa people, messages, photos, memories and game state are
 * emptied from the baked snapshot (renderPage) and arrive at run time from the fenced kiosk door
 * (lib/feed.js decides what), so hiding a message or rotating a code takes effect on the next poll
 * instead of living on in a player's cache.
 *
 * The engine (lib/client/*.js) and the time rules (lib/timeline.js) are inlined: ES5 only, checked
 * by the tests with acorn at ecmaVersion 5.
 */

const fs = require('fs');
const path = require('path');
const feed = require('./feed');

const winterStyle = fs.readFileSync(path.join(__dirname, 'client', 'winter.css'), 'utf8');
const CLIENT_DIR = path.join(__dirname, 'client');
const SOURCES = ['core.js', 'draw.js', 'cabin.js', 'winter.js', 'scenes.js'];
let ENGINE = null;
let TIMELINE = null;
function engineSource() {
  if (!ENGINE) {
    ENGINE = '(function(){\n' + SOURCES.map((f) => fs.readFileSync(path.join(CLIENT_DIR, f), 'utf8')).join('\n') + '\n})();';
    TIMELINE = fs.readFileSync(path.join(__dirname, 'timeline.js'), 'utf8');
  }
  return { engine: ENGINE, timeline: TIMELINE };
}

const THEME_FIELD = { name: 'theme', type: 'select', label: 'Theme', default: 'inherit', options: [
  { value: 'inherit', label: 'The experience\'s theme' }, { value: 'classic', label: 'Classic Christmas' },
  { value: 'winter', label: 'Winter Wonderland' }, { value: 'northpole', label: 'North Pole Operations' }, { value: 'cozy', label: 'Cozy Christmas' }] };
const QUALITY_FIELD = { name: 'quality', type: 'select', label: 'Visual quality', default: 'inherit', options: [
  { value: 'inherit', label: 'The experience\'s setting' }, { value: 'auto', label: 'Automatic' }, { value: 'high', label: 'High' },
  { value: 'standard', label: 'Standard' }, { value: 'low', label: 'Low power' }, { value: 'static', label: 'Static (no animation)' }] };
const CABIN = [
  { name: 'cabin', type: 'checkbox', label: 'Christmas cabin artwork (fireplace and countdown)', default: true },
  { name: 'use_mantel', type: 'checkbox', label: 'Follow saved mantel in HolidayTinker (overrides the settings below when saved)', default: true },
  { name: 'sock_count', type: 'number', label: 'Cabin stockings (0 to 16; blank: follow names or show 3 plain)' },
  { name: 'stitch', type: 'select', label: 'Stocking embroidery', default: 'auto', options: [
    { value: 'auto', label: 'Automatic (names, or initials when space is short)' }, { value: 'name', label: 'Names' },
    { value: 'initial', label: 'Initials' }, { value: 'blank', label: 'Blank' }] },
];
const PINE = { name: 'pine_art', type: 'checkbox', label: 'Lakeside Christmas tree artwork', default: true };
const POLE = [
  { name: 'norad_embed', type: 'checkbox', label: 'NORAD Tracks Santa — enable on this widget even when off in Christmas settings (experimental)', default: false },
  { name: 'observatory', type: 'checkbox', label: 'Santa’s observatory (off for classic operations map)', default: true },
  { name: 'norad', type: 'checkbox', label: 'Observatory QR to noradsanta.org (official tracking on Dec 24)', default: false },
];
const RADIO = {
  merry: 'https://stream.halloweenradio.net/listen/merry_christmas_radio/mp3',
  happy: 'https://stream.halloweenradio.net/listen/happy_christmas_radio/mp3',
};
const TUNER = { name: 'radio', type: 'select', label: 'Live internet radio (external connection, use only where authorized)', default: 'off', options: [
  { value: 'off', label: 'Off' }, { value: 'merry', label: 'Merry Christmas Radio' }, { value: 'happy', label: 'Happy Christmas Radio' },
] };
const plates = new Map();
function plate(name) {
  if (!plates.has(name)) {
    try {
      const buf = fs.readFileSync(path.join(__dirname, name + '.jpg'));
      if (buf[0] !== 255 || buf[1] !== 216 || buf[2] !== 255) throw new Error('Invalid JPEG');
      plates.set(name, 'data:image/jpeg;base64,' + buf.toString('base64'));
    } catch { plates.set(name, ''); }
  }
  return plates.get(name);
}
const MUSIC = [TUNER,
  { name: 'audio_content_id', type: 'text', label: 'Audio library ID (optional, fallback for radio). Use widget mute. Player mute may not silence this sound.' },
  { name: 'volume', type: 'number', label: 'Volume (0 to 100; 0 is silent)', default: 40 },
  { name: 'mute', type: 'checkbox', label: 'Mute (keep the audio item and volume)', default: false },
];

/*
 * The cabin artwork (lib/cabin.jpg, lib/socks.jpg) travels inside the page as data: URLs, so the
 * page draws it with no extra request (and from a copy a player still holds, without the server;
 * see docs/KNOWN-LIMITATIONS.md, "Offline"). Built once: a separate script, so
 * the per-render JSON stays small. A missing or damaged file leaves the cabin off (the procedural
 * fireplace and backgrounds draw instead), never a broken plugin.
 */
const ART_FILES = ['cabin.jpg', 'socks.jpg'];
let ART = null;
function artScript() {
  if (ART !== null) return ART;
  try {
    const urls = ART_FILES.map((file) => {
      const b = fs.readFileSync(path.join(__dirname, file));
      if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) throw new Error(`${file} is not a JPEG`);
      return 'data:image/jpeg;base64,' + b.toString('base64');
    });
    // security-ok(server-html-interp): base64 of this plugin's own JPEG files, escaped by scriptJson
    ART = `<script>var HT_ART=${scriptJson(urls)};</script>`;
  } catch (e) {
    console.warn('[holidaytinker] cabin artwork unavailable, using the drawn fireplace:', e.message);
    ART = '';
  }
  return ART;
}
const COMMON = [
  { name: 'display_code', type: 'text', label: 'Display code (Plugins > HolidayTinker > Screens)', required: true, placeholder: 'htd_...' },
  THEME_FIELD, QUALITY_FIELD,
  { name: 'reduced_motion', type: 'checkbox', label: 'Reduce motion', default: false },
];
const SCENE_OPTIONS = [{ value: 'auto', label: 'Follow the schedule' }, { value: 'demo', label: 'The Five-Minute Christmas (demo)' },
  ...['countdown', 'dashboard', 'fireplace', 'tree', 'photos', 'messages', 'dinner', 'trivia', 'activities', 'memories', 'northpole', 'morning', 'greeting'].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))];

const RADIO_ONLY = [TUNER, { ...MUSIC[1], label: 'Optional library item ID for radio failures only' }, ...MUSIC.slice(2)];
const WIDGETS = Object.freeze([
  { type: 'holidaytinker-experience', scene: 'auto', label: 'HolidayTinker: whole experience (follows the schedule)', icon: '🎄', fields: [...COMMON, ...CABIN, PINE, ...POLE, ...MUSIC,
    { name: 'scene', type: 'select', label: 'Show', default: 'auto', options: SCENE_OPTIONS },
    { name: 'sections', type: 'text', label: 'Dashboard sections (comma separated, blank: the experience\'s)', placeholder: 'clock, countdown, messages, photos' }] },
  { type: 'holidaytinker-countdown', scene: 'countdown', label: 'HolidayTinker: Christmas countdown', icon: '⏳', fields: [...COMMON, ...CABIN, ...RADIO_ONLY,
    { name: 'show_seconds', type: 'checkbox', label: 'Show seconds', default: true }] },
  { type: 'holidaytinker-dashboard', scene: 'dashboard', label: 'HolidayTinker: Christmas dashboard', icon: '🗓️', fields: [...COMMON,
    { name: 'sections', type: 'text', label: 'Sections (comma separated)', placeholder: 'clock, countdown, dinner, messages, photos, qr' },
    { name: 'family_label', type: 'text', label: 'Family tile heading (optional)', placeholder: 'Tonight' },
    { name: 'family_text', type: 'text', label: 'Family tile text; may use data sources, e.g. {{ds:family.tonight_dinner}}' }] },
  { type: 'holidaytinker-fireplace', scene: 'fireplace', label: 'HolidayTinker: animated fireplace', icon: '🔥', fields: [...COMMON, ...CABIN,
    { name: 'intensity', type: 'select', label: 'Fire', default: '2', options: [{ value: '1', label: 'Gentle' }, { value: '2', label: 'Cozy' }, { value: '3', label: 'Roaring' }] },
    { name: 'stockings', type: 'checkbox', label: 'Stockings on the mantel', default: true },
    { name: 'caption', type: 'checkbox', label: 'Show the greeting', default: true },
    ...MUSIC] },
  { type: 'holidaytinker-tree', scene: 'tree', label: 'HolidayTinker: Christmas tree', icon: '🎄', fields: [...COMMON, PINE, ...RADIO_ONLY,
    { name: 'lights', type: 'select', label: 'Lights', default: 'twinkle', options: [{ value: 'twinkle', label: 'Twinkle' }, { value: 'chase', label: 'Chase' }, { value: 'steady', label: 'Steady' }, { value: 'rainbow', label: 'Rainbow' }, { value: 'warm', label: 'Warm white' }] },
    { name: 'ornament_per_message', type: 'checkbox', label: 'An ornament for every approved message', default: false },
    { name: 'ornament_per_guest', type: 'checkbox', label: 'An ornament for every trivia player', default: false }] },
  { type: 'holidaytinker-photos', scene: 'photos', label: 'HolidayTinker: family photo wall', icon: '📸', fields: [...COMMON,
    { name: 'interval', type: 'number', label: 'Seconds per set', default: 8 }] },
  { type: 'holidaytinker-messages', scene: 'messages', label: 'HolidayTinker: message wall', icon: '💌', fields: [...COMMON,
    { name: 'interval', type: 'number', label: 'Seconds per message', default: 9 }] },
  { type: 'holidaytinker-dinner', scene: 'dinner', label: 'HolidayTinker: dinner countdown', icon: '🍽️', fields: COMMON },
  { type: 'holidaytinker-trivia', scene: 'trivia', label: 'HolidayTinker: Christmas trivia (host screen)', icon: '❓', fields: COMMON },
  { type: 'holidaytinker-activities', scene: 'activities', label: 'HolidayTinker: games (polls, roulette, bingo, Guess Who)', icon: '🎲', fields: COMMON },
  { type: 'holidaytinker-memories', scene: 'memories', label: 'HolidayTinker: Christmas memories', icon: '📜', fields: [...COMMON,
    { name: 'interval', type: 'number', label: 'Seconds per memory', default: 10 }] },
  { type: 'holidaytinker-northpole', scene: 'northpole', label: 'HolidayTinker: North Pole Operations', icon: '🛷', fields: [...COMMON, ...POLE, ...RADIO_ONLY] },
  { type: 'holidaytinker-morning', scene: 'morning', label: 'HolidayTinker: Christmas morning', icon: '🎁', fields: COMMON },
  { type: 'holidaytinker-demo', scene: 'demo', label: 'HolidayTinker: The Five-Minute Christmas (demo)', icon: '🎬', fields: [
    { name: 'display_code', type: 'text', label: 'Display code (optional: blank plays the built-in demo on its own)', placeholder: 'htd_...' },
    THEME_FIELD, QUALITY_FIELD, { name: 'reduced_motion', type: 'checkbox', label: 'Reduce motion', default: false }] },
]);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/* JSON that is safe inside <script>: no closing tag, no comment opener, no line separators. */
function scriptJson(v) {
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(new RegExp(String.fromCharCode(0x2028), 'g'), '\\u2028').replace(new RegExp(String.fromCharCode(0x2029), 'g'), '\\u2029');
}

const FONTS = {
  serif: "Georgia,'Times New Roman','DejaVu Serif',serif",
  sans: "system-ui,-apple-system,'Segoe UI',Roboto,Ubuntu,'Helvetica Neue',Arial,sans-serif",
  mono: "'DejaVu Sans Mono',Menlo,Consolas,'Liberation Mono','Courier New',monospace",
};

/* Engines without CSS variables keep the baked color: every var() gets a literal declaration first. */
function withFallbacks(text) {
  return text.replace(/([a-z-]+):var\(--([a-z0-9]+),(#[0-9a-fA-F]{6})\)/g, '$1:$3;$1:var(--$2,$3)');
}

function css(p) {
  return withFallbacks(`*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden;background:${p.bg};color:${p.text}}
body{font-family:${FONTS.sans};font-size:2.6vmin;line-height:1.3;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
.f-serif{font-family:${FONTS.serif}}.f-mono{font-family:${FONTS.mono}}
#bg,#bgs{position:fixed;left:0;top:0;width:100%;height:100%;display:block}
#vig{position:fixed;left:0;top:0;right:0;bottom:0;pointer-events:none;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 45%,rgba(0,0,0,.5) 100%)}
.nocanvas #bg,.nocanvas #bgs{display:none}.nocanvas{background:linear-gradient(160deg,${p.bg2},${p.bg})}
#stage{position:fixed;left:0;top:0;right:0;bottom:0}
.holder{position:absolute;left:0;top:0;right:0;bottom:0;opacity:1;transition:opacity .7s ease}
.fade{opacity:0!important}
.scene{position:absolute;left:0;top:0;right:0;bottom:0;display:flex;flex-direction:column;padding:4.5vmin 5.5vmin}
.hd{display:flex;align-items:center;gap:2vmin;min-height:5vmin}
.hd-title{font-size:4.2vmin;font-weight:700;letter-spacing:.02em;color:var(--accent,${p.accent});text-shadow:0 .3vmin 1.2vmin rgba(0,0,0,.45);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:70vw}
.hd-sub{font-size:2.4vmin;opacity:.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.badge{font-size:1.7vmin;border:.25vmin solid currentColor;color:var(--accent,${p.accent});border-radius:.8vmin;padding:.3vmin 1.1vmin;text-transform:uppercase;letter-spacing:.12em;white-space:nowrap}
.main{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center}
.center{align-items:center;text-align:center}.bottom{justify-content:flex-end;align-items:center;text-align:center;padding-bottom:6vmin}
.muted{opacity:.75}.small{font-size:2vmin}
.merry{font-size:9vmin;font-weight:700;line-height:1.05;color:var(--light,${p.light});text-shadow:0 0 3vmin rgba(255,220,150,.45),0 .4vmin 1.4vmin rgba(0,0,0,.5);margin:1vmin 0;max-width:92vw;word-wrap:break-word}
.merry.small{font-size:4.6vmin}.merry.huge{font-size:11vmin}
.sub{font-size:3.4vmin;margin-top:1.5vmin;max-width:80vw;text-shadow:0 .3vmin 1vmin rgba(0,0,0,.5)}
.sub.small{font-size:2.4vmin}
.cd-label{font-size:3.4vmin;letter-spacing:.3em;text-transform:uppercase;color:var(--accent,${p.accent});margin-bottom:2.5vmin;text-shadow:0 .3vmin 1vmin rgba(0,0,0,.5)}
.cd{display:flex;gap:2.6vmin;justify-content:center;flex-wrap:wrap}
.cd-cell{min-width:17vmin;padding:2.2vmin 1.6vmin 1.6vmin;border-radius:2vmin;background:rgba(0,0,0,.28);border:.2vmin solid rgba(255,255,255,.14);box-shadow:0 1vmin 3vmin rgba(0,0,0,.35)}
.cd-v{display:block;font-size:13vmin;line-height:1;font-weight:700;font-variant-numeric:tabular-nums;color:var(--light,${p.light});transition:transform .35s ease,opacity .35s ease}
.cd-v.tick{transform:translateY(-.8vmin);opacity:.55}
.cd-l{display:block;margin-top:1vmin;font-size:2.2vmin;text-transform:uppercase;letter-spacing:.2em;opacity:.8}
.cd.compact .cd-cell{min-width:10vmin;padding:1.2vmin 1vmin 1vmin;border-radius:1.4vmin}.cd.compact .cd-v{font-size:6.5vmin}.cd.compact .cd-l{font-size:1.5vmin}
.cd-date{margin-top:3vmin;font-size:2.8vmin}
.card{background:rgba(0,0,0,.32);border:.2vmin solid rgba(255,255,255,.16);border-radius:2vmin;padding:3vmin 3.6vmin;box-shadow:0 1.2vmin 4vmin rgba(0,0,0,.35);transition:opacity .7s ease}
.r-winter .card,.r-winter .cd-cell,.r-winter .tile{background:rgba(12,30,64,.66);border-color:rgba(230,240,255,.5);box-shadow:0 1vmin 3vmin rgba(7,20,46,.45),0 0 0 .1vmin rgba(255,255,255,.08) inset}
.r-winter .cd-date,.r-winter .sub,.r-winter .merry,.r-winter .empty,.r-winter .fire-cap,.r-winter .tree-cap{text-shadow:0 0 1.2vmin rgba(7,20,46,.95),0 .2vmin .6vmin rgba(7,20,46,.95)}
.r-cozy .card,.r-cozy .cd-cell,.r-cozy .tile{background:rgba(40,18,8,.55);border-color:rgba(255,190,120,.3)}
.r-northpole .card,.r-northpole .cd-cell,.r-northpole .tile,.term{background:rgba(0,20,12,.72);border:.2vmin solid rgba(92,255,157,.45);border-radius:1vmin;box-shadow:0 0 2vmin rgba(92,255,157,.15) inset}
.rot-box{position:relative;width:100%;flex:1;min-height:0;display:flex;align-items:center;justify-content:center}
.rot-box>*{position:absolute;max-width:100%;max-height:100%}
.rot-box.big .msg-t{font-size:5.4vmin}
.msg{max-width:80vw;text-align:center}.msg-t{font-size:4vmin;line-height:1.25;white-space:pre-wrap;word-wrap:break-word;overflow:hidden;max-height:52vh}
.msg-by{margin-top:2vmin;font-size:2.6vmin;color:var(--accent,${p.accent})}.msg-by:before{content:'\\2013  '}
.empty{font-size:3vmin;text-align:center}
.split{flex-direction:row;align-items:stretch;gap:4vmin}.split .rot-box{flex:1}
.side{width:30vmin;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.qr{background:#fff;padding:1.4vmin;border-radius:1.4vmin;width:26vmin;height:26vmin;flex:none}.qr img{width:100%;height:100%;display:block}
.qr.small{width:17vmin;height:17vmin}.qr-l{margin-top:1.5vmin;font-size:2.4vmin;font-weight:700}.qr-s{font-size:1.9vmin}
.greet-rot{position:relative;height:16vmin;width:70vw;margin-top:3vmin}.greet-rot>*{position:absolute;left:0;right:0}
.greet{text-align:center;background:transparent;border:none;box-shadow:none}.greet-t{font-size:6vmin;font-weight:700;color:var(--accent,${p.accent})}.greet-l{font-size:2.2vmin}
.string-lights{display:flex;justify-content:space-between;padding:0 2vmin;margin:1vmin 0 0}
.string-lights i{display:block;width:1.6vmin;height:2.2vmin;border-radius:50% 50% 45% 45%;background:#ffd36b;box-shadow:0 0 2vmin #ffd36b}
.string-lights .b1{background:#ff7b7b;box-shadow:0 0 2vmin #ff7b7b}.string-lights .b2{background:#8fd3ff;box-shadow:0 0 2vmin #8fd3ff}.string-lights .b3{background:#b6ff9e;box-shadow:0 0 2vmin #b6ff9e}
body:not(.still) .string-lights i{animation:tw 2.4s ease-in-out infinite}.string-lights i:nth-child(odd){animation-delay:1.2s}
@keyframes tw{0%,100%{opacity:1}50%{opacity:.45}}
.pola-wall{position:relative}.pola-set{position:absolute;left:0;right:0;top:0;bottom:0;display:flex;align-items:center;justify-content:center;gap:4vmin;transition:opacity .8s ease}
.pola{background:#fbfaf6;padding:1.6vmin 1.6vmin 0;border-radius:.4vmin;box-shadow:0 1.6vmin 4vmin rgba(0,0,0,.5);width:30vw;max-width:46vh;color:#2a2a2a}
.pola.big{width:auto;max-width:100%;max-height:100%}
.pola-img{background:#ddd;position:relative;overflow:hidden;aspect-ratio:4/3;width:100%}
.pola-img img,.pola-img canvas{display:block;width:100%;height:100%;object-fit:cover}
.pola.big .pola-img{width:70vh;width:min(60vw,70vh);max-width:100%}
.pola-c{font-family:${FONTS.serif};font-style:italic;font-size:2.4vmin;text-align:center;padding:1.2vmin 0 1.6vmin;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pola.broken .pola-img{background:linear-gradient(135deg,#d9d4c7,#b9b2a2)}.pola.broken img{visibility:hidden}
.fire-cap,.tree-cap{position:absolute;left:0;right:0;bottom:4vmin;text-align:center;text-shadow:0 .3vmin 1.2vmin rgba(0,0,0,.8)}
.fire-t,.tree-t{font-size:4.4vmin;font-weight:700;color:var(--light,${p.light})}.fire-s{font-size:2.6vmin}
.tree-cap{bottom:auto;top:4vmin}
.dash{display:flex;flex-direction:row;flex-wrap:wrap;gap:2.4vmin;align-content:stretch;justify-content:center}
.tile{flex:0 0 31.6%;min-width:26vmin;min-height:20vmin;background:rgba(0,0,0,.28);border:.2vmin solid rgba(255,255,255,.14);border-radius:2vmin;padding:2.4vmin;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;position:relative;overflow:hidden}
.dash.n2 .tile,.dash.n4 .tile{flex-basis:48.6%}.dash.n1 .tile{flex-basis:100%}
.tile-l{font-size:2vmin;letter-spacing:.22em;text-transform:uppercase;color:var(--accent,${p.accent});margin-bottom:1.2vmin}
.tile .rot-box{min-height:14vmin}.tile .msg-t{font-size:3vmin}.tile .card{padding:1.6vmin 2vmin}
.tile .rot-box.photo .pola{max-width:90%}.tile .pola.big .pola-img{width:30vh;width:min(34vw,30vh)}
.clk{font-size:12vmin;font-weight:700;line-height:1;font-variant-numeric:tabular-nums;color:var(--light,${p.light})}.clk-d{font-size:2.8vmin;margin-top:1vmin}
.agenda{list-style:none;margin:0;padding:0;text-align:left;font-size:2.3vmin}.agenda li{margin:.8vmin 0}.agenda b{color:var(--accent,${p.accent})}
.tq-n{font-size:2.4vmin;letter-spacing:.2em;text-transform:uppercase}
.tq{font-size:5vmin;font-weight:700;max-width:86vw;margin:2vmin 0 3vmin;line-height:1.2}
.choices{display:flex;flex-wrap:wrap;gap:2vmin;width:86vw;justify-content:center}.choices.one{flex-direction:column;width:auto;min-width:40vw}
.choice{flex:1 1 40%;display:flex;align-items:center;gap:2vmin;text-align:left;font-size:3.4vmin;padding:2vmin 2.4vmin;border-radius:1.6vmin;background:rgba(0,0,0,.35);border:.25vmin solid rgba(255,255,255,.2);position:relative;overflow:hidden;transition:opacity .4s ease,background .4s ease}
.choice b{display:inline-block;width:5.4vmin;height:5.4vmin;line-height:5.4vmin;text-align:center;border-radius:50%;background:var(--accent,${p.accent});color:#1a1a1a;flex:none}
.choice.right{background:rgba(60,170,90,.55);border-color:#9bf0b0}.choice.dim{opacity:.45}
.choice .tally{position:absolute;left:0;bottom:0;height:.8vmin;background:var(--light,${p.light});opacity:.8}
.tq-foot{display:flex;gap:3vmin;align-items:center;margin-top:3vmin;width:60vw}.tq-count{white-space:nowrap}
.tq-timer{flex:1;height:1.2vmin;background:rgba(255,255,255,.15);border-radius:1vmin;overflow:hidden}.tq-timer i{display:block;height:100%;background:var(--accent,${p.accent});transition:width 1s linear}
.lb{list-style:none;margin:0;padding:0;width:60vw}.lb li{display:flex;align-items:center;gap:2vmin;font-size:3.6vmin;padding:1.2vmin 2vmin;margin:1vmin 0;background:rgba(0,0,0,.3);border-radius:1.2vmin}
.lb li.first{background:rgba(232,196,106,.35)}.lb .r{width:5vmin;color:var(--accent,${p.accent})}.lb .t{flex:1;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.poll{width:76vw;margin:1vmin 0 2vmin}.poll-r{display:flex;align-items:center;gap:2vmin;margin:1.6vmin 0;font-size:3vmin}
.poll-o{width:30vw;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.poll-b{display:block;height:4vmin;border-radius:1vmin;background:var(--accent,${p.accent});transition:width .8s ease}.poll-n{min-width:5vmin;text-align:left}
.wheel{width:52vmin;height:52vmin;margin:1vmin 0}
.bingo{display:flex;flex-wrap:wrap;gap:1.4vmin;justify-content:center;max-width:86vw;margin-top:2vmin}.bingo-c{font-size:2.4vmin;padding:1.2vmin 1.8vmin}.bingo-c.last{font-size:4vmin;background:rgba(232,196,106,.35)}
.gw{display:flex;gap:4vmin;align-items:center;justify-content:center}.gw .pola.big .pola-img{width:52vh;width:min(40vw,52vh)}
.np-title{font-family:${FONTS.mono};letter-spacing:.15em}
.np{flex-direction:row;gap:2.4vmin;align-items:stretch;margin-top:2vmin}
.np-map{flex:1.6;position:relative;overflow:hidden;min-height:30vh}.np-map canvas{position:absolute;left:0;top:0;width:100%;height:100%}
.np-side{flex:1;display:flex;flex-direction:column;gap:2vmin;min-width:0}
.np-table,.np-stats,.np-eta{padding:1.6vmin 2vmin;font-family:${FONTS.mono}}
.np-row{display:flex;justify-content:space-between;gap:2vmin;font-size:2.3vmin;padding:.55vmin 0;border-bottom:.15vmin dashed rgba(92,255,157,.22)}
.np-k{opacity:.8;white-space:nowrap}.np-v{color:var(--light,${p.light});text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.np-big{font-size:7.4vmin;font-weight:700;color:var(--light,${p.light});font-variant-numeric:tabular-nums;letter-spacing:.05em}
.np-foot{display:flex;gap:3vmin;margin-top:2vmin;padding:1.4vmin 2vmin;font-family:${FONTS.mono};font-size:2.2vmin;height:6.4vmin;position:relative}
.np-log,.np-greet{position:relative;flex:1;overflow:hidden}.np-log>*,.np-greet>*{position:absolute;left:0;right:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.np-line{background:transparent!important;border:none!important;box-shadow:none!important;padding:0}
.m-title{font-family:${FONTS.mono};font-size:4.4vmin;letter-spacing:.18em;color:var(--accent,${p.accent});margin-bottom:3vmin}
.m-lines{font-family:${FONTS.mono};text-align:left;font-size:3vmin;padding:2.4vmin 3vmin;min-width:60vw;max-width:88vw}
.m-line{margin:.7vmin 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.m-line.ok b{color:#5cff9d}.m-line.warn b{color:#ffd36b}
.m-bar{width:60vw;height:1.4vmin;background:rgba(255,255,255,.12);border-radius:1vmin;margin-top:2.4vmin;overflow:hidden}.m-bar i{display:block;height:100%;width:0;background:#5cff9d;transition:width 1s linear}
.m-success{font-family:${FONTS.mono};font-size:8vmin;font-weight:700;color:#5cff9d;margin-top:3vmin;text-shadow:0 0 3vmin rgba(92,255,157,.7)}
body:not(.still) .m-success{animation:pulse 1.2s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.55}}
.mem-y{font-size:3.4vmin;font-weight:700;color:var(--accent,${p.accent});letter-spacing:.08em}.mem-q{font-size:2.6vmin;margin:.6vmin 0 1.6vmin}
.mem-years{display:flex;gap:2vmin;justify-content:center;flex-wrap:wrap;margin-top:1vmin}.mem-yr{font-size:2vmin;padding:.6vmin 1.6vmin;border-radius:2vmin;border:.2vmin solid rgba(255,255,255,.25);opacity:.6;transition:opacity .5s ease}.mem-yr.on{opacity:1;background:rgba(232,196,106,.3);border-color:var(--accent,${p.accent})}
.m-quiet{font-size:5vmin;font-style:italic;opacity:.85}
.m-settled{align-self:flex-start;text-align:left}.m-settled .merry{font-size:5.4vmin}.m-grid{width:100%;flex:1;margin-top:2vmin}
.s-closing .main{margin:0 -5.5vmin -4.5vmin;padding:10vmin 5vmin 5vmin;flex:0 0 auto;margin-top:auto;background:linear-gradient(rgba(0,0,0,0),rgba(0,0,0,.72) 45%)}
.intro-t{font-size:10vmin;font-weight:700;color:var(--light,${p.light});text-shadow:0 0 3vmin rgba(255,220,150,.5)}
.net{position:absolute;right:3vmin;bottom:2vmin;font-size:1.7vmin;opacity:.7}
@media (orientation:portrait){
 body{font-size:2.4vmax}.scene{padding:5vmin 5vmin}
 .hd-title{font-size:4.4vmin}.merry{font-size:10vmin}.cd-cell{min-width:20vmin}.cd-v{font-size:14vmin}
 .split,.np,.gw{flex-direction:column}.side{width:auto;flex-direction:row;gap:3vmin}
 .np-map{min-height:34vh}.tile{flex-basis:47%;min-width:0;min-height:0;padding:1.6vmin}.dash.n1 .tile,.dash.n2 .tile,.dash.n3 .tile{flex-basis:100%}
 .clk{font-size:9vmin}.tile .cd.compact .cd-cell{min-width:8vmin}.tile .merry.small{font-size:4vmin}.tile .qr.small{width:14vmin;height:14vmin}.tile .rot-box{min-height:10vmin}
 .np-title{font-size:3.4vmin;letter-spacing:.06em}.s-np .hd{flex-wrap:wrap}
 .pola{width:62vw;max-width:62vw}.pola-set.n3 .pola:nth-child(3){display:none}.pola-set{flex-direction:column;gap:3vmin}
 .choices{width:90vw}.choice{flex-basis:100%}.poll{width:90vw}.poll-o{width:34vw}.lb{width:88vw}.m-lines{min-width:88vw;font-size:2.8vmin}
}
@media (prefers-reduced-motion:reduce){.holder,.card,.pola-set,.cd-v,.choice{transition:none!important}.string-lights i,.m-success{animation:none!important}}
.still .holder,.still .card,.still .pola-set,.still .cd-v{transition:none!important}
.q-static .string-lights i,.q-static .m-success{animation:none!important}.q-static .holder,.q-static .card,.q-static .pola-set,.q-static .cd-v{transition:none!important}
.nogap .hd>*,.nogap .cd>*,.nogap .split>*,.nogap .pola-set>*,.nogap .dash>*,.nogap .choices>*,.nogap .choice>*,.nogap .tq-foot>*,.nogap .lb li>*,.nogap .poll-r>*,.nogap .bingo>*,.nogap .gw>*,.nogap .np>*,.nogap .np-side>*,.nogap .np-row>*,.nogap .np-foot>*,.nogap .mem-years>*,.nogap .side>*{margin:1vmin}
.noar .pola-img{height:0;padding-bottom:75%}.noar .pola-img img,.noar .pola-img canvas{position:absolute;left:0;top:0}`);
}

function notConfigured(esc, message) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="st-widget" content="holidaytinker"><meta name="referrer" content="no-referrer">'
    + '<style>html,body{margin:0;height:100%;background:#0b2418;color:#fbf4e4;font-family:system-ui,sans-serif}'
    + 'div{display:flex;height:100%;align-items:center;justify-content:center;text-align:center;padding:6vmin;font-size:3vmin;opacity:.8}</style></head>'
    + `<body><div>${esc(message)}</div></body></html>`;
}

function clampInt(v, min, max, d) { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : d; }

/*
 * One page for one widget. svc and codes come from index.js; `opts.snapshot` (the dashboard's
 * preview) replaces the network: the page then never polls and shows exactly the data given.
 */
function renderPage({ type, config, ctx, svc, codes, packs, opts = {} }) {
  const esc = ctx.escapeHtml;
  const def = WIDGETS.find((w) => w.type === type) || WIDGETS[0];
  const cfg = config || {};
  const code = typeof cfg.display_code === 'string' ? cfg.display_code.trim() : '';
  const nowMs = ctx.now instanceof Date ? ctx.now.getTime() : Date.now();
  let exp = null;
  let state = null;
  if (code) {
    const parsed = codes.parse(code);
    const ws = parsed && parsed.purpose === 'display' ? svc.store.workspaceOfExperience(parsed.expId) : null;
    if (ws && ctx.workspaceId && ws === ctx.workspaceId) {
      try {
        state = svc.store.load(ws);
        exp = state.experiences.find((e) => e.id === parsed.expId) || null;
        if (exp && !codes.verify(parsed, exp.codes.display)) exp = null;
      } catch { exp = null; }
    }
  }
  const pack = (exp && packs.get(exp.pack)) || packs.get('christmas') || packs.values().next().value;
  if (!pack) return notConfigured(esc, 'HolidayTinker: no experience pack is installed.');
  if (!exp && def.scene !== 'demo' && !opts.snapshot) return notConfigured(esc, pack.strings.not_configured || 'HolidayTinker: paste a display code into this widget.');
  if (exp && !exp.enabled && !opts.snapshot) return notConfigured(esc, pack.strings.unavailable || 'This display is not available right now.');

  // The baked snapshot: settings only, no guest content (see the header comment).
  let snapshot = opts.snapshot || null;
  if (!snapshot && exp) {
    const full = feed.display(state, exp, pack, nowMs, svc.codesFor);
    // Pages are cached by players for up to a year: no guest content and no personal names either
    // (first names, roulette names, the people in Secret Santa); they arrive from the feed at run time.
    snapshot = { ...full, exp: { ...full.exp, northpole: { ...full.exp.northpole, norad_embed: false }, names: [] }, messages: [], photos: [], memories: [], mem_page: null, trivia: { state: 'idle' }, poll: null, guesswho: null,
      roulette: { names: [], current: null, remaining: 0, turns: 0 }, bingo: { phrases: 0, called: [], called_count: 0, players: 0 }, santa: { drawn: false, people: 0 } };
  }
  if (!snapshot) {
    const theme = pack.themes.find((t) => t.id === pack.default_theme) || pack.themes[0];
    snapshot = {
      v: 1, server_now: nowMs, offset_min: 0,
      exp: { id: null, name: pack.demo.title, household: pack.demo.household, theme: theme.id, themes: pack.themes, palette: theme.palette, renderer: theme.renderer,
        font: theme.font, quality: 'auto', reduced_motion: false, target: pack.target.at, target_label: pack.target.label, hold_hours: pack.target.hold_hours,
        timeline: [], default_scene: 'countdown', sections: ['clock', 'countdown', 'messages', 'photos'], greeting: '', names: [],
        dinner: { meal: 'Christmas dinner', at: '12-25T17:00', state: 'auto' }, morning: { ...pack.morning, humor: pack.morning.humor, replay_at: null },
        northpole: { ...pack.northpole }, override: null, demo: { state: 'stopped' }, activity: { kind: 'none' }, guests: { enabled: false, messages: false } },
      messages: [], photos: [], memories: [], trivia: { state: 'idle' }, poll: null, roulette: { names: [] }, bingo: { called: [] }, guesswho: null, santa: { drawn: false },
    };
  }
  const themeId = cfg.theme && cfg.theme !== 'inherit' ? cfg.theme : snapshot.exp.theme;
  const theme = pack.themes.find((t) => t.id === themeId) || pack.themes[0];
  const sections = typeof cfg.sections === 'string' && cfg.sections.trim()
    ? cfg.sections.split(',').map((s) => s.trim()).filter((s) => ['clock', 'countdown', 'dinner', 'greeting', 'messages', 'photos', 'activities', 'qr', 'family'].includes(s)).slice(0, 6)
    : null;
  let scene = def.scene;
  if (type === 'holidaytinker-experience' && typeof cfg.scene === 'string' && SCENE_OPTIONS.some((o) => o.value === cfg.scene)) scene = cfg.scene;
  if (opts.scene) scene = opts.scene;

  // Music or crackle: the operator's own content library item, resolved inside this workspace, and
  // only when it would be heard (not muted, volume above 0), so a silent screen never requests it.
  let audioUrl = '';
  const volume = clampInt(cfg.volume, 0, 100, 40);
  const muted = cfg.mute === true || cfg.mute === 'true' || volume === 0;
  // A player that keeps one soundtrack across the playlist plays it itself (server/lib/festive-audio.js).
  const playerAudio = !!(ctx && ctx.playerAudio);
  const audible = !muted && !opts.snapshot && !playerAudio;
  const radioUrl = audible && def.fields.includes(TUNER) && typeof cfg.radio === 'string' &&
    Object.prototype.hasOwnProperty.call(RADIO, cfg.radio) ? RADIO[cfg.radio] : '';
  const localTrack = type === 'holidaytinker-fireplace' || type === 'holidaytinker-experience';
  if (!playerAudio && (localTrack || radioUrl) && def.fields.some((f) => f.name === 'audio_content_id') && !muted && typeof cfg.audio_content_id === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(cfg.audio_content_id.trim())) {
    try { audioUrl = ctx.resolveImage(cfg.audio_content_id.trim()) || ''; } catch { audioUrl = ''; }
    if (audioUrl && !/^(https?:\/\/|\/uploads\/)/.test(audioUrl)) audioUrl = '';
  }
  const familyText = typeof cfg.family_text === 'string' ? ctx.interpolate(cfg.family_text).slice(0, 200) : '';

  // The cabin draws behind the fireplace and the countdown (also inside the schedule and the demo).
  const cabin = ['auto', 'demo', 'fireplace', 'countdown'].includes(scene) && cfg.cabin !== false && cfg.cabin !== 'false' && !!artScript();
  const demoTrivia = pack.demo.trivia.map((id) => pack.trivia.find((q) => q.id === id)).filter(Boolean);
  const hasQr = !!(exp && exp.guests.enabled && exp.base_url);
  const enabled = (v) => v !== false && v !== 'false';
  const alpine = enabled(cfg.pine_art) && ['auto', 'demo', 'tree'].includes(scene) ? plate('pines') : '';
  const observatory = enabled(cfg.observatory) && ['auto', 'demo', 'northpole', 'arrival'].includes(scene) ? plate('observatory') : '';
  const norad = observatory && (cfg.norad === true || cfg.norad === 'true');
  const htCfg = {
    norad_embed: !!observatory && !opts.snapshot && (cfg.norad_embed === true || cfg.norad_embed === 'true'),
    norad: !!norad, norad_qr: norad ? require('./qr').dataUri('https://www.noradsanta.org/') : '',
    widget: type,
    scene,
    code: exp ? code : '',
    origin: exp && exp.base_url ? exp.base_url : '',
    poll_ms: clampInt(opts.pollMs, 200, 600000, 20000),
    live_poll_ms: clampInt(opts.livePollMs, 200, 60000, 4000),
    rot_ms: opts.rotMs ? clampInt(opts.rotMs, 50, 600000, 0) : 0,   // tests only (never from widget config)
    quality: ['auto', 'high', 'standard', 'low', 'static'].includes(cfg.quality) ? cfg.quality : 'inherit',
    reduced_motion: cfg.reduced_motion === true || cfg.reduced_motion === 'true',
    // Only the widget's own theme choice; 'inherit' follows the experience's theme as the feed
    // reports it, so a theme chosen in the dashboard reaches screens that already have this page.
    theme: cfg.theme && cfg.theme !== 'inherit' && pack.themes.some((t) => t.id === cfg.theme) ? cfg.theme : 'inherit',
    palette: theme.palette,
    themes: pack.themes,
    preview: !!opts.snapshot,
    qr: hasQr,
    offset_min: snapshot.offset_min || 0,
    snapshot,
    s: pack.strings,
    months: MONTHS,
    days: DAYS,
    opts: {
      room: cabin,
      use_mantel: cfg.use_mantel !== false && cfg.use_mantel !== 'false',
      count: cfg.sock_count == null || cfg.sock_count === '' ? -1 : clampInt(cfg.sock_count, 0, 16, -1),
      stitch: ['initial', 'name', 'blank'].includes(cfg.stitch) ? cfg.stitch : 'auto',
      show_seconds: cfg.show_seconds !== false && cfg.show_seconds !== 'false',
      sections,
      interval: clampInt(cfg.interval, 4, 120, 0) || undefined,
      intensity: clampInt(cfg.intensity, 1, 3, 2),
      stockings: cfg.stockings !== false && cfg.stockings !== 'false',
      caption: cfg.caption !== false && cfg.caption !== 'false',
      lights: ['twinkle', 'chase', 'steady', 'rainbow', 'warm'].includes(cfg.lights) ? cfg.lights : 'twinkle',
      ornament_per_message: cfg.ornament_per_message === true || cfg.ornament_per_message === 'true',
      ornament_per_guest: cfg.ornament_per_guest === true || cfg.ornament_per_guest === 'true',
      audio_url: audioUrl, radio_url: radioUrl, audio_muted: muted,
      volume: volume / 100,
      family_label: typeof cfg.family_label === 'string' ? cfg.family_label.slice(0, 40) : '',
      family_text: familyText,
    },
    pack: {
      greetings: pack.greetings,
      northpole: { route: pack.northpole.route, weather: pack.northpole.weather, log: pack.northpole.log, presents_total: pack.northpole.presents_total },
      demo: { sequence: pack.demo.sequence, messages: pack.demo.messages, photos: pack.demo.photos, memories: pack.demo.memories, trivia_q: demoTrivia, household: pack.demo.household },
    },
  };
  if (opts.demoEpoch !== undefined) htCfg.demo_epoch = opts.demoEpoch;
  const { engine, timeline } = engineSource();
  const title = (exp && exp.name) || pack.demo.title;
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="st-widget" content="holidaytinker"><meta name="referrer" content="no-referrer">'
    // security-ok(server-html-interp): title escaped; palette colors validated #rrggbb by the pack loader
    + `<title>${esc(title)}</title><style>${css(theme.palette)} .hearth .fire-cap{bottom:0;padding:9vmin 4vmin 3vmin;background:linear-gradient(transparent,rgba(15,5,0,.92));color:#ffefd2}
.hearth .fire-cap,.hearth .s-countdown{font-family:Georgia,'Times New Roman',serif}.hearth .s-countdown .hd-title{color:#e8c46a}
.hearth .fire-cap:empty{display:none}.hearth .fire-t{font:italic 5vmin Georgia,serif;color:#fff1d9}.hearth .fire-s{opacity:1}
.hearth .s-countdown{background:radial-gradient(ellipse at center,rgba(3,17,29,.92),rgba(5,15,23,.65) 44%,rgba(10,5,2,.26) 80%);text-shadow:0 .3vmin 1vmin #130900;color:#fff2d8}
.hearth .s-countdown .cd-label{font:italic 7vmin Georgia,serif;letter-spacing:.01em;text-transform:none;color:#ffe2a7}
.hearth .s-countdown .cd-cell{border:0;background:none;border-radius:0}.hearth .s-countdown .cd-v{font:normal 14vmin Georgia,serif;color:#fff6de}
.hearth .s-countdown .cd-l{opacity:1;color:#ffdd9c}.hearth .s-countdown .cd-date{opacity:1}
${winterStyle}</style></head>`
    + `<body class="f-${esc(theme.font)} r-${esc(theme.renderer)}"><canvas id="bgs"></canvas><canvas id="bg"></canvas><div id="vig"></div><div id="stage"></div>`
    // security-ok(server-html-interp): scriptJson escapes < > & and line separators; timeline and engine are this plugin's own source files
    + `<script>var HT_CFG=${scriptJson(htCfg)};</script>${cabin ? artScript() : ''}${alpine || observatory ? `<script>var HT_WINTER=${scriptJson({ tree: alpine, pole: observatory })};</script>` : ''}<script>${timeline}</script><script>${engine}</script></body></html>`;
}

/*
 * What this widget plays in a playlist, for players that keep one soundtrack across items
 * (server/lib/festive-audio.js). The same rules as the page: a radio station where the widget has
 * the tuner, else a library item on the fireplace or whole experience; mute or volume 0 ends the
 * soundtrack; nothing configured inherits it. -> null | { stop } | { id, url, volume } | { content_id, volume }
 */
function playlistAudio(type, cfg) {
  const def = WIDGETS.find((w) => w.type === type);
  if (!def || !cfg || typeof cfg !== 'object') return null;
  const volume = clampInt(cfg.volume, 0, 100, 40);
  if (cfg.mute === true || cfg.mute === 'true' || volume === 0) return { stop: true };
  if (def.fields.includes(TUNER) && typeof cfg.radio === 'string' && Object.prototype.hasOwnProperty.call(RADIO, cfg.radio)) {
    return { id: `radio:${cfg.radio}`, url: RADIO[cfg.radio], volume: volume / 100 };
  }
  const local = type === 'holidaytinker-fireplace' || type === 'holidaytinker-experience';
  if (local && typeof cfg.audio_content_id === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(cfg.audio_content_id.trim())) {
    return { content_id: cfg.audio_content_id.trim(), volume: volume / 100 };
  }
  return null;
}

module.exports = { WIDGETS, renderPage, playlistAudio, scriptJson, engineSource, css };
