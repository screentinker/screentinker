/*
 * PREVIEW FRAMES BEHIND A LOGIN PROXY (forward auth in front of the whole host).
 *
 * The dashboard shows slides and slide templates in iframes sandboxed to allow-scripts: an opaque
 * origin. Chrome sends no SameSite=Lax cookie with that frame's own requests, so a proxy guarding the
 * whole host answers its photos, clips and fonts with a login redirect, and the preview shows text
 * without pictures. The slide page already tells its parent what failed (lib/slide-render.js
 * MEDIA_SCRIPT `urls`, FONT_SCRIPT `need`); the web player answers that in its preview
 * (player/index.html answerSlideMediaFromNetwork, answerSlideFonts). This is the same answer for the
 * dashboard: the page is a same-origin client WITH the proxy's cookie, so it fetches those files and
 * hands the bytes back.
 *
 * Only to the document this page loaded into a preview frame (setPreviewSrc, setPreviewSrcdoc,
 * #1106), only same-origin /uploads/content and /fonts paths exactly as written (which the frame
 * shows anyway), each file fetched once while it is remembered (small files are kept for the next
 * preview, within a total cap), a few at a time per frame, and nothing over the size cap. Without a proxy nothing has failed, nothing is
 * asked for, and nothing happens.
 */

const MAX_BYTES = 128 * 1024 * 1024;

/*
 * ⚠️ A path is fetched only as written. The rules accept `%`, and the URL parser turns an encoded
 * dot segment (`%2e%2e`) into `..` when fetch() builds the request: /uploads/content/%2e%2e/%2e%2e/
 * api/auth/me passed and fetched /api/auth/me with the proxy's cookie. So no literal `..`, no
 * encoded dot, slash or backslash before the query, and the path must resolve to itself on this
 * origin. The player and the frame script do the same (test/frame-bridge.test.js).
 */
export function samePath(p) {
  if (typeof p !== 'string' || p.charAt(0) !== '/') return false;
  const q = p.indexOf('?');
  const head = q < 0 ? p : p.slice(0, q);
  if (head.indexOf('..') >= 0 || /%(?:2e|2f|5c)/i.test(head)) return false;
  const origin = (typeof location !== 'undefined' && location.origin && location.origin !== 'null') ? location.origin : 'http://localhost';
  try {
    const u = new URL(p, origin);
    // Compared decoded: the parser percent-encodes a name like café.woff2, which is the same file.
    return u.origin === origin && decodeURI(u.pathname + u.search) === decodeURI(p);
  } catch { return false; }
}

export function mediaPath(p) {
  if (typeof p !== 'string' || p.length > 512 || p.indexOf('/uploads/content/') !== 0) return null;
  if (/[\\#\s]/.test(p) || !samePath(p)) return null;
  const q = p.indexOf('?');
  if (q >= 0 && !/^\?rev=[A-Za-z0-9._-]{1,64}$/.test(p.slice(q))) return null;
  return p;
}

export function fontPath(p) {
  return typeof p === 'string' && p.length < 512 && p.indexOf('/fonts/') === 0
    && !/[?#\\\s]/.test(p) && samePath(p) ? p : null;
}

/*
 * What was fetched, so the next preview of the same slide does not fetch it again. Keyed by the
 * path without its query: the static route ignores ?rev, so /uploads/content/big.jpg?rev=1..N is
 * one file, and a frame that varies the rev must not make this page fetch and keep it N times.
 * Bounded: a file over KEEP_BYTES is handed over and not kept, and past KEEP_TOTAL bytes or
 * KEEP_ENTRIES files the least recently used ones are dropped (a Map keeps insertion order).
 */
const KEEP_BYTES = 8 * 1024 * 1024;
export const KEEP_TOTAL = 64 * 1024 * 1024;
export const KEEP_ENTRIES = 256;
const fetched = new Map();   // path without query -> { pending: Promise<Blob|null>, size }
export function fileKey(p) {
  const q = p.indexOf('?');
  return q < 0 ? p : p.slice(0, q);
}
function fetchBytes(p, fetchFn) {
  const key = fileKey(p);
  let entry = fetched.get(key);
  if (entry) {
    fetched.delete(key);
    fetched.set(key, entry);   // most recently used last
    return entry.pending;
  }
  entry = { pending: loadBytes(p, fetchFn), size: 0 };
  fetched.set(key, entry);
  entry.pending.then((b) => {
    if (fetched.get(key) !== entry) return;
    // A clip is handed over once and not held in memory for the rest of the session.
    if (b && b.size > KEEP_BYTES) entry.pending = Promise.resolve(null);
    else entry.size = b ? b.size : 0;
    evictKept();
  });
  return entry.pending;
}
function evictKept() {
  let total = 0;
  for (const e of fetched.values()) total += e.size;
  for (const [key, e] of fetched) {
    if (total <= KEEP_TOTAL && fetched.size <= KEEP_ENTRIES) break;
    fetched.delete(key);
    total -= e.size;
  }
}
/* For the tests: what is remembered, oldest first. */
export function keptFiles() { return [...fetched.keys()]; }
export function forgetKept() { fetched.clear(); }
async function loadBytes(p, fetchFn) {
  try {
    const r = await fetchFn(p, { credentials: 'same-origin' });
    if (!r.ok) return null;
    if ((Number(r.headers.get('content-length')) || 0) > MAX_BYTES) {
      try { if (r.body && r.body.cancel) r.body.cancel(); } catch { /* */ }
      return null;
    }
    const b = await r.blob();
    if (b.size > MAX_BYTES || /^text\/html/i.test(b.type || '')) return null;   // a login page is not a photo
    return b;
  } catch { return null; }
}

/*
 * THE FRAME BRIDGE (server lib/frame-bridge.js has the frame's half and the reasons): a widget,
 * kiosk or template frame's GET of a path a screen reads without signing in, fetched here with this
 * page's cookie (never the dashboard token) when the proxy turned the frame away. The same list as
 * the server's and the player's; test/frame-bridge.test.js keeps the three equal.
 */
export const FRAME_BRIDGE_RULES = [
  /^\/uploads\/content\/[^?#\\\s]+(?:\?rev=[A-Za-z0-9._-]{1,64})?$/,
  /^\/fonts\/[^?#\\\s]+$/,
  /^\/api\/news-feeds\/(?:items|image)(?:\?[A-Za-z0-9=&%._~+-]*)?$/,
  /^\/api\/widgets\/[A-Za-z0-9_-]{1,64}\/(?:data|queue|curbside|social)\.json(?:\?[A-Za-z0-9=&%._~+-]*)?$/,
  /^\/api\/widgets\/[A-Za-z0-9_-]{1,64}\/bi-image\.png(?:\?[A-Za-z0-9=&%._~+-]*)?$/,
  /^\/api\/templates\/asset\/[0-9a-f]{64}\/[^?#\\\s]+$/,
];

export function frameBridgePath(p) {
  if (typeof p !== 'string' || !p || p.length > 2048 || !samePath(p)) return null;
  return FRAME_BRIDGE_RULES.some((r) => r.test(p)) ? p : null;
}

/*
 * At most this many fetches in flight for one frame, so a frame cannot have this page pull blob
 * after blob of up to MAX_BYTES at once and run the tab out of memory. A widget asks for a handful
 * at a time; one over the cap gets "no" at once and keeps its own failure.
 */
export const MAX_IN_FLIGHT = 4;
/*
 * A slide media or font ask that finds every slot busy waits for one (#1107). The slide script
 * reports a failed path only once, so an ask dropped here left that picture missing for the rest of
 * the preview. At most MAX_WAITING asks wait per frame; past that the ask is dropped as before, so a
 * frame posting the same ask over and over still cannot queue work without end. A bridge GET does
 * not wait: it is answered "no" at once and the frame keeps its own failure.
 */
export const MAX_WAITING = 8;
const inFlight = new WeakMap();   // frame window -> fetches (or slide media/font answers) running for it
const waiting = new WeakMap();    // frame window -> [resolve] of asks waiting for a slot
function takeSlot(src) {
  const running = inFlight.get(src) || 0;
  if (running >= MAX_IN_FLIGHT) return false;
  inFlight.set(src, running + 1);
  return true;
}
function waitForSlot(src) {
  if (takeSlot(src)) return Promise.resolve(true);
  const queue = waiting.get(src) || [];
  if (queue.length >= MAX_WAITING) return Promise.resolve(false);
  waiting.set(src, queue);
  return new Promise((resolve) => { queue.push(resolve); });
}
function freeSlot(src) {
  const queue = waiting.get(src);
  // The slot passes straight to the oldest waiting ask, so the count stays as it is.
  if (queue && queue.length) { queue.shift()(true); return; }
  inFlight.set(src, (inFlight.get(src) || 1) - 1);
}

async function answerBridge(ev, d, fetchFn) {
  if (d.op === 'hello') {
    try { ev.source.postMessage({ type: 'st-frame-bridge', op: 'ready', ok: true }, '*'); } catch { /* frame gone */ }
    return;
  }
  if (d.op !== 'get') return;
  const reply = { type: 'st-frame-bridge', op: 'reply', id: d.id, ok: false };
  const p = typeof d.id === 'number' ? frameBridgePath(d.path) : null;
  const src = ev.source;
  if (p && takeSlot(src)) {
    try {
      // Not cached here: a board's data.json is polled for changes.
      const r = await fetchFn(p, { credentials: 'same-origin', redirect: 'error' });
      const ctype = (r.headers && r.headers.get('content-type')) || '';
      if (r.ok && (Number(r.headers.get('content-length')) || 0) <= MAX_BYTES && !/^text\/html/i.test(ctype)) {
        const b = await r.blob();
        if (b.size <= MAX_BYTES) Object.assign(reply, { ok: true, status: r.status, ctype, body: b });
      } else {
        try { if (r.body && r.body.cancel) r.body.cancel(); } catch { /* */ }
      }
    } catch { /* the frame keeps its own failure */ } finally {
      freeSlot(src);
    }
  }
  try { src.postMessage(reply, '*'); } catch { /* frame gone */ }
}

/* Answer one message. Exported for the tests; `fetchFn` and `isOurFrame` are injected there. */
export async function answerFrameAssetRequest(ev, { fetchFn = fetch, isOurFrame } = {}) {
  const d = ev && ev.data;
  if (!d || !ev.source || (d.type !== 'st-slide-media' && d.type !== 'st-slide-fonts' && d.type !== 'st-frame-bridge')) return;
  if (!isOurFrame(ev.source, d.key)) return;
  if (d.type === 'st-frame-bridge') { await answerBridge(ev, d, fetchFn); return; }
  if (d.type === 'st-slide-media' ? (!d.urls || typeof d.urls !== 'object') : !Array.isArray(d.need)) return;
  // A slide or font answer holds one of the frame's slots while it runs, like a bridge fetch. With
  // every slot taken it waits for one (a few at most, see MAX_WAITING).
  const src = ev.source;
  if (!(await waitForSlot(src))) return;
  try {
    const files = {};
    let any = false;
    if (d.type === 'st-slide-media') {
      for (const id of Object.keys(d.urls).slice(0, 48)) {
        const p = id.length <= 128 ? mediaPath(d.urls[id]) : null;
        const b = p && await fetchBytes(p, fetchFn);
        if (b) { files[id] = b; any = true; }
      }
      if (any) { try { src.postMessage({ type: 'st-slide-media-reply', files }, '*'); } catch { /* frame gone */ } }
      return;
    }
    for (const raw of d.need.slice(0, 16)) {
      const p = fontPath(raw);
      const b = p && await fetchBytes(p, fetchFn);
      if (b) { files[p] = b; any = true; }
    }
    if (any) { try { src.postMessage({ type: 'st-slide-fonts-reply', files }, '*'); } catch { /* frame gone */ } }
  } finally {
    freeSlot(src);
  }
}

/*
 * ⚠️ ONLY THE PREVIEW FRAMES THIS DASHBOARD MOUNTS. The dashboard also frames pages that are not
 * ours (a designer URL element, a remote URL in the content library, plugin pages). Those get
 * nothing: a preview frame is marked where it is made (markPreviewFrame), and every other frame is
 * ignored whatever it asks, its hello included.
 *
 * ⚠️ AND ONLY THE DOCUMENT THIS DASHBOARD LOADED INTO IT (#1106). A frame keeps its element and its
 * contentWindow when the page inside navigates away (author script setting location, a link the
 * viewer clicks), and both frames are opaque origins, so neither the element nor ev.origin tells
 * the next site from our page. So each load gets a fresh random key: in the URL fragment for a src
 * frame (`#st-bridge=<key>`), in a <meta name="st-bridge"> for a srcdoc frame. Our frame scripts
 * (lib/frame-bridge.js, lib/slide-render.js) send it with every ask. A page the frame navigates to
 * never sees it: the fragment is not sent with requests or in the Referer, and the meta was in our
 * document. A hello alone would not do, because an outside page can post one too.
 * The page's own script can read the key, and it could already ask for anything on the list.
 * Load a preview through setPreviewSrc / setPreviewSrcdoc: a frame only marked gets nothing.
 */
const previewFrames = new WeakSet();
const frameKeys = new WeakMap();   // frame element -> the key of the document this page loaded into it
export function markPreviewFrame(frame) {
  if (frame) previewFrames.add(frame);
  return frame;
}
function newKey() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
/*
 * Only a path on this server ("/..." but not "//host" or "/\\host"): every preview is one of our
 * own pages, and the frame CSP allows nothing else anyway. A new key means a new document only if
 * the address before the fragment changes, so callers load a fresh URL (a session id, ?t=).
 */
export function ownPath(url) {
  return typeof url === 'string' && url.charAt(0) === '/' && url.charAt(1) !== '/' && url.charAt(1) !== '\\';
}
export function setPreviewSrc(frame, url) {
  if (!frame || !ownPath(url)) return frame;
  const key = newKey();
  markPreviewFrame(frame);
  frameKeys.set(frame, key);
  // security-ok(url-sink): ownPath() admits only a path on this origin; the key is 32 hex characters
  frame.src = url + (url.indexOf('#') >= 0 ? '&' : '#') + 'st-bridge=' + key;
  return frame;
}
/* The meta goes after a doctype (before one would put the page in quirks mode), else first. */
export function withBridgeKey(html, key) {
  const meta = `<meta name="st-bridge" content="${key}">`;
  const s = String(html);
  const m = /^\s*<!doctype[^>]*>/i.exec(s);
  return m ? s.slice(0, m[0].length) + meta + s.slice(m[0].length) : meta + s;
}
export function setPreviewSrcdoc(frame, html) {
  // Only into a sandboxed frame (allow-scripts without allow-same-origin): the page runs as an
  // opaque origin, never as the dashboard.
  if (!frame || (frame.getAttribute && frame.getAttribute('sandbox') !== 'allow-scripts')) return frame;
  const key = newKey();
  markPreviewFrame(frame);
  frameKeys.set(frame, key);
  // security-ok(dom-html-sink): written only into a frame sandboxed to allow-scripts (checked above), an opaque origin
  frame.srcdoc = withBridgeKey(html, key);
  return frame;
}
export function isPreviewFrame(win, key) {
  if (!win || typeof document === 'undefined' || typeof key !== 'string' || !key) return false;
  return Array.prototype.some.call(document.querySelectorAll('iframe'),
    (f) => previewFrames.has(f) && f.contentWindow === win && frameKeys.get(f) === key);
}

let installed = false;
export function installFrameAssetBridge() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('message', (ev) => { answerFrameAssetRequest(ev, { isOurFrame: isPreviewFrame }); });
}
