'use strict';
/*
 * A throwaway ScreenTinker server for the Roku test harnesses: start it, make an admin, upload test
 * media, pair a code and give the display a published playlist. Shared by run-app.js and
 * screenshot-app.js so both drive the server the way the dashboard does.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
// The first account on a fresh self-hosted server needs the setup code (lib/setup-code.js); preset
// it as an installer would, and send it with the first registration.
const SETUP_CODE = 'ROKU-TEST-' + require('crypto').randomBytes(4).toString('hex').toUpperCase();
const { spawn, spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..', '..');

/** A port nothing is listening on, from the OS. A random pick could land on a server another run left up. */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = require('net').createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/**
 * What a failed fetch() actually hit. Node's fetch (undici) throws a bare "TypeError: fetch failed"
 * and keeps the reason in err.cause (ECONNREFUSED, ECONNRESET, UND_ERR_SOCKET "other side closed",
 * UND_ERR_HEADERS_TIMEOUT...). CI logs showed only "fetch failed", which named neither the URL nor
 * the reason (2026-12-02), so every harness error goes through this.
 */
function fetchError(e, method, url) {
  const c = e && e.cause;
  const why = c ? [c.code, c.message].filter(Boolean).join(' ') : '';
  return `${method} ${url} failed: ${e && e.name === 'TimeoutError' ? 'no answer in time' : (e && e.message)}${why ? ` (${why})` : ''}`;
}

/*
 * The connection-level errors that a stale keep-alive socket produces: the client reuses an idle
 * connection at the moment the server closes it (Node's server drops idle keep-alive sockets after
 * 5 s; a starved runner can deliver that close late, after the client has already written the next
 * request on it). Nothing reached the application, so a GET on a fresh connection is safe to repeat.
 * ECONNREFUSED is NOT here: after a successful boot it means the server is gone, a real failure.
 */
const STALE_SOCKET = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);

async function start({ serverDir = process.env.SERVER_DIR || path.join(REPO, 'server'), node = process.env.NODE_FOR_SERVER || process.execPath, env = {}, simHeartbeat = true } = {}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'st-roku-srv-'));
  const proc = spawn(node, ['server.js'], {
    cwd: serverDir,
    /*
     * ⚠️ THE SIMULATOR NEEDS ITS OWN HEARTBEAT, NOT PRODUCTION'S. Neither applies to a real Roku.
     *
     * PING_INTERVAL 5 s, not 15. brs-node runs "async" roUrlTransfers one at a time, synchronously,
     * when the app waits on its port. If the long-poll GET is queued ahead of the device:register
     * POST, the server holds that GET for the reply the POST has not delivered yet, until its next
     * ping. At 15 s that is exactly the app's post timeout, so the session was torn down on some runs
     * and not others (CI, 2026-10-12/13). Measured: 1 post timeout per run at 15 s, 0 at 4-5 s.
     *
     * PING_TIMEOUT 180 s. brs-node runs every SceneGraph thread on one JavaScript thread, so while
     * playback is busy the socket task can miss a pong deadline; at a 4 s interval and a 30 s timeout
     * the server closed the session ~4 times a run, and even at 60 s a heavily loaded CI runner still
     * starved pongs long enough to mark the device offline mid-run and fail "the display is not
     * online" (2026-10-27, main). The heartbeat timeout is a brs-node threading artifact that does
     * not apply to a real Roku, and this functional run does not test it (run-protocol.js --e2e
     * covers ping/pong), so set it well beyond the whole run's duration (~115 s: 80 s playback plus
     * pairing and the online check) so a starved pong cannot tear the session down here. The app
     * derives its own deadline from the open packet, so it relaxes with it.
     *
     * simHeartbeat: false keeps the server's production heartbeat, for run-protocol.js --e2e, which
     * runs the codec alone (no SceneGraph) and checks the real ping/pong.
     */
    env: { ...process.env, PORT: String(port), DATA_DIR: path.join(work, 'data'), SELF_HOSTED: 'true', NODE_ENV: 'development', ST_SETUP_CODE: SETUP_CODE, JWT_SECRET: crypto.randomBytes(16).toString('hex'), ...(simHeartbeat ? { PING_INTERVAL: '5000', PING_TIMEOUT: '180000' } : {}), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  /*
   * Wait for the server to answer, by the clock rather than by a count of tries. A fresh database's
   * first boot (13 tables rebuilt by the tenant cascade, the version-history baseline, every column
   * migration) took about a minute on a slow CI runner, and the old budget (120 tries x 500 ms)
   * gave up just as the banner printed (2026-10-12, main after v2.6.1). Each probe has its own
   * timeout, so one request that hangs cannot spend the whole budget.
   */
  const BOOT_BUDGET_MS = 150000;
  const preflightLines = () => log.split('\n').filter((l) => l.includes('[preflight]')).map((l) => l + '\n').join('');
  const t0 = Date.now();
  let up = false;
  // exitCode for an exit, signalCode for a kill (the OOM killer): either way it is gone.
  const gone = () => proc.exitCode !== null || proc.signalCode !== null;
  const exited = new Promise((r) => { if (gone()) r(); else proc.once('exit', r); });
  while (!up && Date.now() - t0 < BOOT_BUDGET_MS) {
    if (gone()) break;   // it died: say so now, not in 150 s
    try { await fetch(base + '/', { signal: AbortSignal.timeout(5000) }); up = true; }
    catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  if (!up) {
    const why = gone() ? `exited (code ${proc.exitCode}, signal ${proc.signalCode})` : `no answer within ${BOOT_BUDGET_MS / 1000} s`;
    // the caller has no handle to stop() yet: do not leave a half-booted server and its data behind
    if (!gone()) proc.kill('SIGKILL');
    fs.rmSync(work, { recursive: true, force: true });
    throw new Error(`server did not start (${why}):\n` + preflightLines() + log.slice(-2000));
  }
  console.log(`  test> server up in ${((Date.now() - t0) / 1000).toFixed(1)} s on port ${port}`);
  // A slow boot is most often the dependency preflight (server/lib/preflight-deps.js) running npm
  // before listen: show what it did, so a slow run says why.
  if (preflightLines()) console.log(preflightLines().trimEnd().split('\n').map((l) => '  server> ' + l).join('\n'));
  const s = {
    base, work, proc, log: () => log,
    /**
     * fetch() against this server, with errors that say what failed: the URL, undici's cause, and
     * whether the server process is still running. A GET that hit a stale keep-alive socket
     * (STALE_SOCKET) is repeated up to twice on a new connection, and says so in the log; nothing
     * else is retried. Each try is bounded (120 s) so a hung request fails with its URL instead of
     * at undici's 300 s header timeout.
     */
    async request(url, opts = {}) {
      const method = (opts.method || 'GET').toUpperCase();
      for (let attempt = 1; ; attempt++) {
        try {
          return await fetch(url, { signal: AbortSignal.timeout(120000), ...opts });
        } catch (e) {
          const msg = fetchError(e, method, url);
          const code = e && e.cause && e.cause.code;
          // A dying server resets the socket a moment before its 'exit' event: give that a moment,
          // so the message says the server is gone rather than blaming the connection.
          if (STALE_SOCKET.has(code) || code === 'ECONNREFUSED') await Promise.race([exited, new Promise((r) => setTimeout(r, 300))]);
          if (gone()) {
            throw new Error(`${msg}; the server process has exited (code ${proc.exitCode}, signal ${proc.signalCode}). Last server output:\n${log.slice(-1500)}`, { cause: e });
          }
          if (method !== 'GET' || !STALE_SOCKET.has(code) || attempt >= 3) throw new Error(msg, { cause: e });
          console.log(`  test> ${msg}; retrying on a new connection (try ${attempt + 1} of 3)`);
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    },
    async api(p, opts = {}, token = s.token) {
      const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) };
      if (opts.body && typeof opts.body === 'string') headers['Content-Type'] = 'application/json';
      const r = await s.request(base + '/api' + p, { ...opts, headers });
      const text = await r.text();
      let body; try { body = JSON.parse(text); } catch { body = text; }
      if (!r.ok) throw new Error(`${opts.method || 'GET'} ${p} -> ${r.status} ${text.slice(0, 300)}`);
      return body;
    },
    async admin() {
      const reg = await s.api('/auth/register', { method: 'POST', body: JSON.stringify({ email: `admin-${crypto.randomBytes(3).toString('hex')}@roku.test`, password: crypto.randomBytes(12).toString('base64url') + 'aA1!', name: 'Roku test', setup_code: SETUP_CODE }) }, null);
      s.token = reg.token;
      return reg;
    },
    async upload(file, mime) {
      const fd = new FormData();
      fd.append('files', new Blob([fs.readFileSync(file)], { type: mime }), path.basename(file));
      const r = await s.request(base + '/api/content', { method: 'POST', headers: { Authorization: `Bearer ${s.token}` }, body: fd });
      const body = await r.json();
      if (!r.ok) throw new Error('upload: ' + JSON.stringify(body).slice(0, 300));
      const list = Array.isArray(body) ? body : (body.content || body.items || [body]);
      return list[0];
    },
    /** A 1280x720 test-pattern clip we generate ourselves (no third-party media). */
    testVideo(seconds = 4) {
      const f = path.join(work, 'test-pattern.mp4');
      spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=1280x720:r=30:d=${seconds}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', f]);
      return f;
    },
    /** A short generated tone (no third-party media): `ext` picks the container, e.g. wav, ogg. */
    testAudio(seconds = 3, ext = 'wav') {
      const f = path.join(work, `test-tone.${ext}`);
      const codec = ext === 'ogg' ? ['-c:a', 'libvorbis'] : [];
      spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, ...codec, f]);
      return f;
    },
    async widget(type, name, config) {
      return s.api('/widgets', { method: 'POST', body: JSON.stringify({ widget_type: type, name, config }) });
    },
    /** Pair a code, put `items` on the display and publish them. Returns the device id. */
    async pairAndAssign(code, items, name = 'Roku lobby', layoutId = null) {
      const r = await s.api('/provision/pair', { method: 'POST', body: JSON.stringify({ pairing_code: code, name, browser_timezone: 'America/Chicago' }) });
      let id = r.id || (r.device && r.device.id);
      if (!id) {
        const list = await s.api('/devices');
        id = (Array.isArray(list) ? list : list.devices)[0].id;
      }
      // the display's zone, as an operator sets it in the dashboard (the payload's tz_table follows it)
      await s.api(`/devices/${id}`, { method: 'PUT', body: JSON.stringify({ timezone: 'America/Chicago', ...(layoutId ? { layout_id: layoutId } : {}) }) });
      for (const it of items) await s.api(`/assignments/device/${id}`, { method: 'POST', body: JSON.stringify(it) });
      const dev = await s.api(`/devices/${id}`);
      const plId = dev.playlist_id || (dev.device && dev.device.playlist_id);
      // edits land in the draft; publishing is what puts them on screen
      await s.api(`/playlists/${plId}/publish`, { method: 'POST', body: '{}' });
      return id;
    },
    /** A layout with the given zones ([{ name, x, y, w, h }] in percent); returns it with zone ids. */
    async layout(name, zones) {
      return s.api('/layouts', { method: 'POST', body: JSON.stringify({ name, zones: zones.map((z, i) => ({ name: z.name, x_percent: z.x, y_percent: z.y, width_percent: z.w, height_percent: z.h, z_index: i, sort_order: i, background_color: z.bg || null })) }) });
    },
    async device(id) {
      const list = await s.api('/devices');
      return (Array.isArray(list) ? list : list.devices).find((x) => x.id === id);
    },
    async stop() {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 400));
      fs.rmSync(work, { recursive: true, force: true });
    },
  };
  return s;
}

/** Copy the app into dir/app and zip it to dir/app.zip. */
function packageApp(dir) {
  const ROKU = path.join(REPO, 'roku');
  const app = path.join(dir, 'app');
  fs.rmSync(app, { recursive: true, force: true });
  fs.mkdirSync(app, { recursive: true });
  for (const f of ['manifest', 'source', 'components', 'images', 'fonts']) fs.cpSync(path.join(ROKU, f), path.join(app, f), { recursive: true });
  const zip = path.join(dir, 'app.zip');
  fs.rmSync(zip, { force: true });
  const r = spawnSync('zip', ['-qr', zip, '.'], { cwd: app });
  if (r.status !== 0) throw new Error('zip failed');
  return zip;
}

module.exports = { start, packageApp, fetchError, REPO };
