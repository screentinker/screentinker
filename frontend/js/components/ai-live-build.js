/*
 * Background AI generation on the page: polling a job, and the LIVE BUILD, the sign assembling
 * itself on the real canvas while it generates (docs/ai-settings.md "Background generation").
 *
 * The server (server/lib/ai-jobs.js) keeps ordered parts on each job:
 *   { type: 'grid', regions: [{ id, x, y, w, h }] }               the planned regions, as faint outlines
 *   { type: 'elements', target: 'design', background, background_image, elements }   Designer elements
 *   { type: 'elements', target: 'slide', background_image, template, fields }        slide elements
 *   { type: 'image', key, asset? | url? | failed? }                 a picture landing in its keyed box
 * and a poll asks only for the parts after the last one it has (?since=N).
 *
 * ⚠️ EVERYTHING HERE IS MODEL OR SERVER DATA, so nothing is markup: nodes are built with
 * createElement, words go in through textContent, numbers through style properties after a finite
 * check, colours through style properties (the browser drops anything that is not a colour), and a
 * picture's address is either an object URL made from an authenticated fetch (Designer assets) or a
 * library path that must start with /uploads/content/.
 *
 * No imports: the views pass in what they need (the API calls, the slide editor's own styleFor), so
 * this runs under the fake DOM in server/test/ai-live-build-frontend.test.js.
 */

export const POLL_MS = 2000;

/* ------------------------------------------------------------------ jobs this page started */

/*
 * ⚠️ A JOB OUTLIVES THE PAGE, SO THE PAGE SAYS WHEN IT IS GOING. A closed tab, a reload or a
 * workspace switch (which reloads) would leave a design or slide job running, and paying for
 * pictures nobody receives. On pagehide, and before a workspace switch, every job registered with
 * cancelOnLeave is sent a keepalive DELETE carrying the token it was STARTED with: after a switch
 * the stored token belongs to another workspace, and that DELETE would be a 404. The server also
 * cancels a design or slide job nobody polls for 150 s, for the cases a browser never reports.
 *
 * pagehide cancels even when event.persisted is true (the page going into the back/forward cache):
 * a page that may never come back must not keep paying. So Back after leaving shows "Generation
 * cancelled" rather than a generation that resumes. That is intended.
 */
const tracked = new Map();   // jobId -> { token, cancelOnLeave }
let pagehideHooked = false;

/** Register a job this page is following; returns the function that forgets it. */
export function trackJob(jobId, { token, cancelOnLeave, win = globalThis.window } = {}) {
  tracked.set(jobId, { token: token || null, cancelOnLeave: !!cancelOnLeave });
  if (!pagehideHooked && win && typeof win.addEventListener === 'function') {
    pagehideHooked = true;
    win.addEventListener('pagehide', () => abandonJobs());
  }
  return () => tracked.delete(jobId);
}

/** DELETE one job with the token it was started with (keepalive, so it survives an unload). */
export function cancelJobWithToken(jobId, token, { fetchImpl = globalThis.fetch, apiBase = '/api' } = {}) {
  if (!/^[a-f0-9]{32}$/.test(String(jobId || ''))) return false;
  try {
    const p = fetchImpl(`${apiBase}/ai/jobs/${jobId}`, {
      method: 'DELETE', keepalive: true,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (p && typeof p.catch === 'function') p.catch(() => {});
    return true;
  } catch { return false; }
}

/** Cancel every followed job that should not outlive the page. Called on pagehide and before a workspace switch. */
export function abandonJobs(opts = {}) {
  const sent = [];
  for (const [jobId, j] of tracked) {
    if (!j.cancelOnLeave) continue;
    if (cancelJobWithToken(jobId, j.token, opts)) sent.push(jobId);
    tracked.delete(jobId);
  }
  return sent;
}

export const _trackedJobs = tracked;

/* ------------------------------------------------------------------ the finished result */

const REF_RE = /^ai-job-asset:([a-f0-9]{32})$/;

/**
 * A done job's result keeps its pictures as `ai-job-asset:<id>` references. Before the result is
 * applied, each one is replaced with a DURABLE data: URL (what the synchronous answer carries and
 * what a saved design stores), never a blob: URL that dies with the page. `toDataUrl(assetId)` is
 * the fetch; each asset is fetched once. `failText` is the (translated) error message when one cannot be loaded.
 */
export async function resolveAssetRefs(value, toDataUrl, cache = new Map(), failText = 'A generated picture could not be loaded.') {
  if (typeof value === 'string') {
    const m = REF_RE.exec(value);
    if (!m) return value;
    if (!cache.has(m[1])) cache.set(m[1], Promise.resolve(toDataUrl(m[1])));
    const url = await cache.get(m[1]);
    if (typeof url !== 'string' || !url.startsWith('data:image/')) throw new Error(failText);
    return url;
  }
  if (Array.isArray(value)) return Promise.all(value.map((v) => resolveAssetRefs(v, toDataUrl, cache, failText)));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = await resolveAssetRefs(v, toDataUrl, cache, failText);
    return out;
  }
  return value;
}
const STAGGER_MS = 100;
const TERMINAL = ['done', 'failed', 'cancelled'];

export const LIVE_CSS = [
  '.ai-live{position:absolute;inset:0;pointer-events:none;z-index:6;overflow:hidden;container-type:size}',
  '.ai-live-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}',
  '.ai-live-grid{position:absolute;border:1px dashed rgba(255,255,255,.35);border-radius:4px;box-sizing:border-box}',
  '.ai-live-in{animation:aiLiveIn .45s ease-out both}',
  '@keyframes aiLiveIn{from{opacity:0;transform:translateY(.6cqh)}to{opacity:1;transform:none}}',
  '.ai-live-shimmer{background:linear-gradient(100deg,rgba(255,255,255,.05) 30%,rgba(255,255,255,.2) 50%,rgba(255,255,255,.05) 70%);background-size:300% 100%;animation:aiLiveShimmer 1.4s linear infinite;border-radius:4px}',
  '@keyframes aiLiveShimmer{from{background-position:100% 0}to{background-position:0 0}}',
  '.ai-live-img{animation:aiLiveFade .5s ease-out both}',
  '@keyframes aiLiveFade{from{opacity:0}to{opacity:1}}',
  '@media (prefers-reduced-motion: reduce){.ai-live-in,.ai-live-img,.ai-live-shimmer{animation:none}}',
].join('\n');

/** True when the person asked for less motion: things then just appear. */
export function prefersReducedMotion(win = globalThis.window) {
  try { return !!(win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const HEX = /^#[0-9a-fA-F]{3,8}$/;
const colour = (v) => (typeof v === 'string' && HEX.test(v) ? v : null);

/** The words for a job's progress ({stage, done, total}), through the page's t(). */
export function progressText(progress, translate) {
  const p = progress && typeof progress === 'object' ? progress : {};
  const stage = ['queued', 'planning', 'filling', 'reviewing', 'fallback', 'images', 'done'].includes(p.stage) ? p.stage : 'working';
  if (stage === 'images' && num(p.total)) return translate('ai.job.images', { done: String(num(p.done) || 0), total: String(p.total) });
  return translate(`ai.job.${stage}`);
}

/**
 * Poll a job until it ends. `getJob(id, since)` is the API call; `onUpdate(job)` gets every answer
 * (its `parts` are only the new ones). Stops early, resolving { status: 'detached' }, as soon as
 * `isAlive()` is false (the dialog closed, the page moved on, or the person cancelled). A few
 * network blips are retried; a 404 (the job is gone) is not.
 */
export async function pollJob({ getJob, jobId, onUpdate, isAlive = () => true, intervalMs = POLL_MS, wait }) {
  const pause = wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let since = 0;
  let misses = 0;
  for (;;) {
    if (!isAlive()) return { status: 'detached' };
    let job;
    try {
      job = await getJob(jobId, since);
      misses = 0;
    } catch (e) {
      if ((e && e.status === 404) || ++misses >= 5) throw e;
      await pause(intervalMs);
      continue;
    }
    if (!isAlive()) return { status: 'detached' };
    const parts = Array.isArray(job && job.parts) ? job.parts : [];
    if (parts.length) since = Math.max(since, ...parts.map((p) => Number(p.seq) || 0));
    if (onUpdate) onUpdate(job);
    if (job && TERMINAL.includes(job.status)) return job;
    await pause(intervalMs);
  }
}

/**
 * The live build, drawn over `host` (the Designer preview or the slide stage) in its own layer.
 *
 *   kind       'design' | 'slide'
 *   styleFor   (slides) the editor's own element style, so a previewed element sits exactly where
 *              the finished one will
 *   assetUrl   (Designer) async (assetId) => object URL of a job asset
 *
 * apply(parts) draws new parts; destroy() removes the layer (the finished design is painted under
 * it first, so taking it away is not a jump). The layer is re-attached if the host repainted.
 */
export function createLiveStage({ host, kind, styleFor, assetUrl, onScreen = () => true, doc = globalThis.document, reducedMotion = prefersReducedMotion() }) {
  if (doc && doc.head && !doc.getElementById('aiLiveCss')) {
    const st = doc.createElement('style');
    st.id = 'aiLiveCss';
    st.textContent = LIVE_CSS;
    doc.head.appendChild(st);
  }
  const root = doc.createElement('div');
  root.className = 'ai-live';
  root.setAttribute('aria-hidden', 'true');
  root.dataset.aiLive = '1';
  const layers = { bg: doc.createElement('div'), grid: doc.createElement('div'), els: doc.createElement('div') };
  for (const k of ['bg', 'grid', 'els']) {
    layers[k].style.position = 'absolute';
    layers[k].style.inset = '0';
    root.appendChild(layers[k]);
  }
  host.appendChild(root);
  const boxes = new Map();         // key -> node that will hold the picture
  const objectUrls = [];
  let entering = 0;                // how many have entered in this batch (for the stagger)
  let destroyed = false;

  const place = (n, x, y, w, h) => {
    if (num(x) != null) n.style.left = `${x}%`;
    if (num(y) != null) n.style.top = `${y}%`;
    if (num(w) != null) n.style.width = `${w}%`;
    if (num(h) != null) n.style.height = `${h}%`;
  };
  const enter = (n) => {
    if (reducedMotion) return;
    n.classList.add('ai-live-in');
    n.style.animationDelay = `${entering++ * STAGGER_MS}ms`;
  };
  const shimmer = (n) => { n.classList.add('ai-live-shimmer'); };

  function drawGrid(part) {
    layers.grid.replaceChildren();
    for (const r of (Array.isArray(part.regions) ? part.regions : []).slice(0, 64)) {
      const n = doc.createElement('div');
      n.className = 'ai-live-grid';
      place(n, r.x, r.y, r.w, r.h);
      layers.grid.appendChild(n);
    }
  }

  function backdrop(bgColour, withImage, dim) {
    const c = colour(bgColour);
    if (c) root.style.background = c;
    layers.bg.replaceChildren();
    if (withImage) {
      const ph = doc.createElement('div');
      ph.style.position = 'absolute';
      ph.style.inset = '0';
      shimmer(ph);
      layers.bg.appendChild(ph);
      boxes.set('background', { node: layers.bg, dim: num(dim) });
    }
  }

  function drawDesign(part) {
    backdrop(part.background, !!part.background_image);
    layers.els.replaceChildren();
    entering = 0;
    for (const e of (Array.isArray(part.elements) ? part.elements : []).slice(0, 60)) {
      if (!e || typeof e !== 'object') continue;
      const n = doc.createElement('div');
      n.style.position = 'absolute';
      if (e.type === 'text') {
        place(n, e.x, e.y);
        if (num(e.fontSize) != null) n.style.fontSize = `${e.fontSize / 10}cqw`;
        if (typeof e.fontFamily === 'string') n.style.fontFamily = e.fontFamily;
        const c = colour(e.color); if (c) n.style.color = c;
        n.style.fontWeight = e.bold ? 'bold' : 'normal';
        if (e.shadow) n.style.textShadow = '2px 2px 4px rgba(0,0,0,0.5)';
        n.style.whiteSpace = 'nowrap';
        n.textContent = String(e.text == null ? '' : e.text);
        enter(n);
      } else if (e.type === 'shape') {
        place(n, e.x, e.y, e.width, e.height);
        const c = colour(e.color); if (c) n.style.background = c;
        if (num(e.opacity) != null) n.style.opacity = String(e.opacity);
        enter(n);
      } else if (e.type === 'image' && typeof e.key === 'string') {
        place(n, e.x, e.y, e.width, e.height);
        shimmer(n);
        boxes.set(e.key, { node: n });
      } else continue;
      layers.els.appendChild(n);
    }
  }

  function drawSlide(part) {
    const tpl = part.template && typeof part.template === 'object' ? part.template : {};
    const fields = part.fields && typeof part.fields === 'object' ? part.fields : {};
    backdrop(tpl.background, !!part.background_image, tpl.background_dim);
    layers.els.replaceChildren();
    entering = 0;
    for (const e of (Array.isArray(tpl.elements) ? tpl.elements : []).slice(0, 60)) {
      if (!e || typeof e !== 'object') continue;
      const n = doc.createElement('div');
      // The editor's own style (positions, sizes, colours), so nothing moves when the real slide lands.
      if (typeof styleFor === 'function') { try { n.style.cssText = `position:absolute;${styleFor(e)}`; } catch { n.style.position = 'absolute'; } }
      else { n.style.position = 'absolute'; const b = e.box || {}; place(n, b.x, b.y, b.w, b.h); }
      if (typeof e.key === 'string' && (e.kind === 'image' || e.kind === 'lettering')) {
        shimmer(n);
        boxes.set(e.key, { node: n, fit: e.fit === 'contain' ? 'contain' : 'cover' });
      } else if (Object.prototype.hasOwnProperty.call(fields, e.slot)) {
        n.textContent = String(fields[e.slot] == null ? '' : fields[e.slot]);
        if (typeof e.key === 'string') boxes.set(e.key, { node: n, fit: 'contain', text: true });
        enter(n);
      } else {
        enter(n);
      }
      layers.els.appendChild(n);
    }
  }

  /** A picture landing in its box: fades in over the shimmer, or the box goes if it failed. */
  async function drawImage(part) {
    const box = boxes.get(part.key);
    if (!box) return;
    if (part.failed) {
      if (box.node !== layers.bg && !box.text) box.node.remove();
      else if (box.node === layers.bg) layers.bg.replaceChildren();
      boxes.delete(part.key);
      return;
    }
    let src = null;
    if (typeof part.url === 'string' && part.url.startsWith('/uploads/content/')) src = part.url;
    else if (typeof part.asset === 'string' && /^[a-f0-9]{32}$/.test(part.asset) && typeof assetUrl === 'function') {
      try { src = await assetUrl(part.asset); } catch { src = null; }
      // Destroyed while it was fetched: nobody will show it, so give the memory back now.
      if (src && destroyed) { try { URL.revokeObjectURL(src); } catch { /* */ } return; }
      if (src) objectUrls.push(src);
    }
    if (!src || destroyed || !/^(\/uploads\/content\/|blob:)/.test(src)) return;
    const img = doc.createElement('img');
    img.alt = '';
    // security-ok(url-sink): src is a library path checked to start with /uploads/content/, or a blob: object URL this page made.
    img.setAttribute('src', src);
    if (!reducedMotion) img.className = 'ai-live-img';
    if (box.node === layers.bg) {
      img.classList.add('ai-live-bg');
      const keep = [img];
      if (box.dim) {
        const scrim = doc.createElement('div');
        scrim.style.position = 'absolute';
        scrim.style.inset = '0';
        scrim.style.background = `rgba(0,0,0,${box.dim})`;
        keep.push(scrim);
      }
      layers.bg.replaceChildren(...keep);
    } else {
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.objectFit = box.fit || 'contain';
      img.style.display = 'block';
      box.node.classList.remove('ai-live-shimmer');
      box.node.replaceChildren(img);
    }
    boxes.delete(part.key);
  }

  /** Put the layer back if the host was repainted, and only while it belongs on screen (its slide). */
  function attach() {
    if (destroyed) return;
    const show = !!onScreen();
    if (show && root.parentNode !== host && host && host.isConnected !== false) host.appendChild(root);
    else if (!show && root.parentNode) root.remove();
  }

  return {
    root,
    attach,
    /** Draw the parts in order (each `elements` part replaces the elements drawn before it). */
    apply(parts) {
      if (destroyed) return;
      attach();
      for (const p of Array.isArray(parts) ? parts : []) {
        if (!p || typeof p !== 'object') continue;
        if (p.type === 'grid') drawGrid(p);
        else if (p.type === 'elements') { if (kind === 'slide' || p.target === 'slide') drawSlide(p); else drawDesign(p); }
        else if (p.type === 'image') drawImage(p);
      }
    },
    destroy() {
      destroyed = true;
      root.remove();
      for (const u of objectUrls) { try { URL.revokeObjectURL(u); } catch { /* */ } }
      objectUrls.length = 0;
    },
  };
}
