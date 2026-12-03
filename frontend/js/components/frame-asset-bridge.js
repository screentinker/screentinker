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
 * Only to a frame this page mounted, only same-origin /uploads/content and /fonts paths (which the
 * frame shows anyway), each fetched once per page load (small files are kept for the next preview),
 * and nothing over the size cap. Without a proxy nothing has failed, nothing is asked for, and
 * nothing happens.
 */

const MAX_BYTES = 128 * 1024 * 1024;
const fetched = new Map();   // path -> Promise<Blob|null>

export function mediaPath(p) {
  if (typeof p !== 'string' || p.length > 512 || p.indexOf('/uploads/content/') !== 0) return null;
  if (p.indexOf('..') >= 0 || /[\\#\s]/.test(p)) return null;
  const q = p.indexOf('?');
  if (q >= 0 && !/^\?rev=[A-Za-z0-9._-]{1,64}$/.test(p.slice(q))) return null;
  return p;
}

export function fontPath(p) {
  return typeof p === 'string' && p.length < 512 && p.indexOf('/fonts/') === 0
    && p.indexOf('..') < 0 && !/[?#\\\s]/.test(p) ? p : null;
}

const KEEP_BYTES = 8 * 1024 * 1024;
function fetchBytes(p, fetchFn) {
  if (!fetched.has(p)) {
    const pending = loadBytes(p, fetchFn);
    fetched.set(p, pending);
    // A clip is handed over once and not held in memory for the rest of the session.
    pending.then((b) => { if (b && b.size > KEEP_BYTES) fetched.set(p, Promise.resolve(null)); });
  }
  return fetched.get(p);
}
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
  if (typeof p !== 'string' || !p || p.length > 2048) return null;
  const q = p.indexOf('?');
  if ((q < 0 ? p : p.slice(0, q)).indexOf('..') >= 0) return null;
  return FRAME_BRIDGE_RULES.some((r) => r.test(p)) ? p : null;
}

async function answerBridge(ev, d, fetchFn) {
  if (d.op === 'hello') {
    try { ev.source.postMessage({ type: 'st-frame-bridge', op: 'ready', ok: true }, '*'); } catch { /* frame gone */ }
    return;
  }
  if (d.op !== 'get') return;
  const reply = { type: 'st-frame-bridge', op: 'reply', id: d.id, ok: false };
  const p = typeof d.id === 'number' ? frameBridgePath(d.path) : null;
  if (p) {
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
    } catch { /* the frame keeps its own failure */ }
  }
  try { ev.source.postMessage(reply, '*'); } catch { /* frame gone */ }
}

/* Answer one message. Exported for the tests; `fetchFn` and `isOurFrame` are injected there. */
export async function answerFrameAssetRequest(ev, { fetchFn = fetch, isOurFrame } = {}) {
  const d = ev && ev.data;
  if (!d || !ev.source || (d.type !== 'st-slide-media' && d.type !== 'st-slide-fonts' && d.type !== 'st-frame-bridge')) return;
  if (!isOurFrame(ev.source)) return;
  if (d.type === 'st-frame-bridge') { await answerBridge(ev, d, fetchFn); return; }
  const files = {};
  let any = false;
  if (d.type === 'st-slide-media') {
    if (!d.urls || typeof d.urls !== 'object') return;
    for (const id of Object.keys(d.urls).slice(0, 48)) {
      const p = id.length <= 128 ? mediaPath(d.urls[id]) : null;
      const b = p && await fetchBytes(p, fetchFn);
      if (b) { files[id] = b; any = true; }
    }
    if (any) { try { ev.source.postMessage({ type: 'st-slide-media-reply', files }, '*'); } catch { /* frame gone */ } }
    return;
  }
  if (!Array.isArray(d.need)) return;
  for (const raw of d.need.slice(0, 16)) {
    const p = fontPath(raw);
    const b = p && await fetchBytes(p, fetchFn);
    if (b) { files[p] = b; any = true; }
  }
  if (any) { try { ev.source.postMessage({ type: 'st-slide-fonts-reply', files }, '*'); } catch { /* frame gone */ } }
}

let installed = false;
export function installFrameAssetBridge() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const isOurFrame = (src) => Array.prototype.some.call(document.querySelectorAll('iframe'), (f) => f.contentWindow === src);
  window.addEventListener('message', (ev) => { answerFrameAssetRequest(ev, { isOurFrame }); });
}
