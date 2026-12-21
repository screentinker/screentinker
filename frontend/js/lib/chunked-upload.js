/*
 * Resumable uploads, client side.
 *
 * ⚠️ THE BUG THIS EXISTS FOR, measured rather than imagined. A customer in Perth uploading to a
 * Hetzner box failed seven times at exactly 125.008–125.012 seconds — a hard ceiling at Cloudflare,
 * not a flaky network — while his 65 successful uploads in the same session peaked at 114.2s. He
 * was living inside a ten-second margin. Selecting several files made failure certain, because the
 * dashboard sent them as ONE request (#212): the bytes scaled with the selection, the 125 seconds
 * did not. His report was "it stays on 1%", which is exactly what an aggregate progress bar does
 * when it is measuring half a gigabyte that will never arrive.
 *
 * So: one session per FILE, one request per CHUNK. Each chunk gets its own budget, and a dropped
 * connection costs one chunk instead of a gigabyte.
 *
 * ⚠️ AND IT SURVIVES A RELOAD. The session id is kept in localStorage against a fingerprint of the
 * file, so closing the tab, a crash, or a laptop lid does not throw away 340MB of progress. The
 * offset is never stored here — it is asked of the server, which reads it from the bytes on disk.
 * A local counter would be a second source of truth that disagrees with reality exactly when it
 * matters, which is after the crash.
 */
import { uploadContext } from '../api.js';

const STORE_KEY = 'st_upload_sessions';
/* A resumable session is worth offering for a day; the server collects them on the same clock. */
const STORE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Identify a file well enough to match it to a session on a later visit.
 *
 * Name + size + last-modified. Not a hash: hashing 500MB in the browser to decide whether to offer
 * a resume would cost more than the resume saves, and the server re-checks the size at finalize —
 * so the worst case of a false match is a refused finalize, not a corrupt file.
 */
function fingerprint(file, folderId) {
  return [file.name, file.size, file.lastModified || 0, folderId || ''].join('|');
}

function readStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    const now = Date.now();
    let changed = false;
    for (const k of Object.keys(raw)) {
      if (!raw[k] || typeof raw[k].at !== 'number' || now - raw[k].at > STORE_TTL_MS) { delete raw[k]; changed = true; }
    }
    if (changed) { try { localStorage.setItem(STORE_KEY, JSON.stringify(raw)); } catch (_) { /* full or blocked */ } }
    return raw;
  } catch (_) {
    // Private windows, blocked site data, corrupt JSON. Resume is an optimisation; losing it must
    // never stop an upload.
    return {};
  }
}

function remember(fp, id) {
  try {
    const store = readStore();
    store[fp] = { id, at: Date.now() };
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch (_) { /* see readStore */ }
}

function forget(fp) {
  try {
    const store = readStore();
    delete store[fp];
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch (_) { /* see readStore */ }
}

async function jsonOrThrow(res) {
  let body = null;
  try { body = await res.json(); } catch (_) { /* some responses have no body */ }
  if (!res.ok) throw Object.assign(new Error((body && body.error) || `HTTP ${res.status}`), { status: res.status, body });
  return body;
}

/*
 * ⚠️ A 429 IS A "WAIT", NOT A FAILURE (QA gaps-7). The session endpoints are rate limited per IP,
 * and a fast LAN upload could outrun the budget; the uploader used to throw on the first 429 and the
 * library showed the file as failed at about 1.2 GB. Now it waits for Retry-After (seconds, or an
 * HTTP date; exponential backoff when absent), then sends the SAME request again. The offset does
 * not move on a refusal, so resending the same chunk is exactly right. Bounded so a server that
 * never stops refusing still ends in an error instead of a tab that spins forever.
 */
const MAX_RATE_LIMIT_RETRIES = 30;
const MAX_RETRY_WAIT_MS = 60 * 1000;

function retryAfterMs(res, attempt) {
  const raw = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('Retry-After') : null;
  if (raw != null && String(raw).trim() !== '') {
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, MAX_RETRY_WAIT_MS);
    const at = Date.parse(raw);
    if (Number.isFinite(at)) return Math.min(Math.max(0, at - Date.now()), MAX_RETRY_WAIT_MS);
  }
  return Math.min(1000 * 2 ** Math.min(attempt, 6), MAX_RETRY_WAIT_MS);
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(Object.assign(new Error('cancelled'), { cancelled: true })); return; }
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(t); reject(Object.assign(new Error('cancelled'), { cancelled: true })); }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** fetch(), with every 429 answered by waiting and asking again. `make` builds a fresh request each time. */
async function fetchPatiently(make, signal, sleep = wait) {
  for (let attempt = 0; ; attempt++) {
    const res = await make();
    if (res.status !== 429 || attempt >= MAX_RATE_LIMIT_RETRIES) return res;
    try { await res.arrayBuffer(); } catch (_) { /* drain; the body says nothing we need */ }
    await sleep(retryAfterMs(res, attempt), signal);
  }
}

/** Ask the server where an existing session got to. Returns null when it is gone or foreign. */
async function describe(id, headers) {
  try {
    const res = await fetch(`/api/content/uploads/${encodeURIComponent(id)}`, { headers });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

/**
 * Upload one file, resuming a previous attempt when there is one.
 *
 * @param {File} file
 * @param {object} opts
 * @param {string|null} opts.folderId
 * @param {(sent:number, total:number)=>void} opts.onProgress  bytes, so the caller can aggregate
 * @param {(info:{offset:number,total:number})=>Promise<boolean>|boolean} opts.onResumeOffer
 *        asked before reusing a session from a previous visit; false starts over
 * @param {AbortSignal} [opts.signal]
 * @param {object} [opts.binding]  uploadContext.bind() from when the file was queued; default: now
 * @returns {Promise<object>} the created content row
 *
 * ⚠️ Every request of the file goes to the workspace it was bound to (api.js uploadContext). A switch
 * to another workspace in another tab used to send the next file there, and a switch in the middle
 * of a file failed it as "no such upload". Now it stops with an error whose code is
 * 'workspace_changed' and that says so, and the half-sent session is given up.
 */
export async function uploadFileResumable(file, opts = {}) {
  const bound = opts.binding || uploadContext.bind();
  const fp = fingerprint(file, opts.folderId || null);
  try {
    return await sendFile(file, opts, bound, fp);
  } catch (err) {
    if (err && err.code === 'workspace_changed' && err.sessionId && bound.startToken) {
      // Give the half-sent bytes back with the token that opened the session (best effort; the
      // sweeper collects it otherwise). Never with the new token: that is another workspace.
      try {
        await fetch(`/api/content/uploads/${encodeURIComponent(err.sessionId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${bound.startToken}` } });
      } catch (_) { /* the sweeper will get it */ }
      forget(fp);
    }
    throw err;
  }
}

async function sendFile(file, opts, bound, fp) {
  const { folderId = null, onProgress = () => {}, onResumeOffer = null, signal } = opts;
  const headers = () => bound.headers();

  let session = null;
  let offset = 0;

  // 1. Is there a session from a previous attempt, and does the server still have it?
  const remembered = readStore()[fp];
  if (remembered && remembered.id) {
    const info = await describe(remembered.id, headers());
    if (info && info.declared_size === file.size && info.offset < file.size) {
      const accept = onResumeOffer ? await onResumeOffer({ offset: info.offset, total: file.size }) : true;
      if (accept) {
        session = { id: info.id, chunk_size: info.chunk_size };
        offset = info.offset;
      } else {
        // They chose to start over: drop the server's bytes rather than leaving them to the sweeper.
        try {
          await fetch(`/api/content/uploads/${encodeURIComponent(info.id)}`, { method: 'DELETE', headers: headers() });
        } catch (_) { /* the sweeper will get it */ }
        forget(fp);
      }
    } else {
      forget(fp);
    }
  }

  // 2. Otherwise open a new one.
  if (!session) {
    const created = await jsonOrThrow(await fetchPatiently(() => fetch('/api/content/uploads', {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: file.name, size: file.size, folder_id: folderId }),
    }), signal, opts.sleep));
    session = { id: created.id, chunk_size: created.chunk_size };
    offset = created.offset || 0;
    remember(fp, session.id);
  }

  onProgress(offset, file.size);
  // Once a session is open, a stop names it so uploadFileResumable can give it up.
  const headersFor = (s) => {
    try { return headers(); } catch (err) { err.sessionId = s.id; throw err; }
  };

  // 3. Send the rest, one chunk at a time.
  /*
   * The SERVER dictates the chunk size (lib/upload-session CHUNK_SIZE) and this is only the
   * fallback for a response that somehow omitted it. Kept equal to the server's value: a fallback
   * that disagrees would silently produce chunks the server rejects at a 409 on every request.
   */
  const chunkSize = session.chunk_size || 1024 * 1024;
  while (offset < file.size) {
    if (signal && signal.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });

    const end = Math.min(offset + chunkSize, file.size);
    const at = offset;
    const res = await fetchPatiently(() => fetch(`/api/content/uploads/${encodeURIComponent(session.id)}`, {
      method: 'PATCH',
      headers: { ...headersFor(session), 'Content-Type': 'application/octet-stream', 'Upload-Offset': String(at) },
      body: file.slice(at, end),
      signal,
    }), signal, opts.sleep);

    if (res.status === 409) {
      /*
       * The server and we disagree about where we are — a response we never saw, or a retry of a
       * chunk that had in fact landed. It TELLS us the offset, so this is a one-round-trip
       * correction rather than a restart. This is why the 409 carries a number.
       */
      const body = await res.json().catch(() => null);
      if (body && Number.isFinite(body.offset)) { offset = body.offset; onProgress(offset, file.size); continue; }
    }

    const body = await jsonOrThrow(res);
    offset = body.offset;
    onProgress(offset, file.size);
  }

  // 4. Assemble and ingest.
  const content = await jsonOrThrow(await fetchPatiently(() => fetch(`/api/content/uploads/${encodeURIComponent(session.id)}/finalize`, {
    method: 'POST',
    headers: { ...headersFor(session), 'Content-Type': 'application/json' },
    body: '{}',
  }), signal, opts.sleep));
  forget(fp);
  return content;
}

/**
 * Upload several files, one after another.
 *
 * ⚠️ SEQUENTIAL ON PURPOSE. Uploading in parallel would put the same total bytes in flight at once
 * and re-create the original problem in a new shape — several slow requests all racing the same
 * ceiling, on a link that is the bottleneck anyway. One at a time also means a failure is one
 * file's problem rather than the whole selection's, which is exactly what was wrong before.
 */
export async function uploadFilesResumable(files, opts = {}) {
  const { onProgress = () => {}, onFileDone = () => {}, ...rest } = opts;
  const total = files.reduce((n, f) => n + f.size, 0);
  let done = 0;
  const results = [];

  for (const file of files) {
    const content = await uploadFileResumable(file, {
      ...rest,
      onProgress: (sent) => onProgress(done + sent, total, file),
    });
    done += file.size;
    results.push(content);
    onFileDone(content, results.length, files.length);
  }
  return results;
}

export { fingerprint as _fingerprint, STORE_KEY as _STORE_KEY, retryAfterMs as _retryAfterMs, fetchPatiently as _fetchPatiently };
