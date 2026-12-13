'use strict';

/*
 * verify5-1: after the HUB removes a child, pairing the child again with a new code brings the link
 * back. The re-pair rewrites the child's edge row in place (same id, new token), and the running
 * uplink client used to keep dialing with the revoked token it was built with ("This connection is
 * no longer authorised") until the child's server restarted. Two real processes, the full cycle:
 *   - link: the hub sees the child connected;
 *   - the child unlinks itself and links again: connected;
 *   - the hub removes the child, the child pairs again with a new code: connected, on the new token;
 *   - the child crashes (SIGKILL) and restarts: it reconnects by itself on its stored token.
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { freePort } = require('./helpers/free-port');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-relink-'));
const PW = 'Passw0rd123';
const JWT = 'relink-' + Math.random().toString(36).slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const servers = {};

async function boot(name, extraEnv) {
  const port = await freePort();
  const dataDir = path.join(TMP, name);
  const logFd = fs.openSync(path.join(TMP, `${name}.log`), 'a');
  const env = { ...process.env, DATA_DIR: dataDir, PORT: String(port), NODE_ENV: 'test', JWT_SECRET: JWT, SELF_HOSTED: 'true', ...extraEnv };
  for (const k of ['MESH_ACCEPT_ENROLLMENT', 'MESH_ALLOW_UPLINK', 'PRIMARY_URL']) if (!(k in extraEnv)) delete env[k];
  const proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', logFd, logFd] });
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/api/status')).ok) { up = true; break; } } catch { /* */ } await sleep(250); }
  if (!up) throw new Error(`${name} did not boot`);
  servers[name] = { name, proc, base, port, dataDir };
  return servers[name];
}
after(() => {
  for (const s of Object.values(servers)) { try { s.proc.kill('SIGKILL'); } catch { /* */ } }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
});

async function api(base, token, method, p, body) {
  const r = await fetch(base + p, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j };
}
async function register(s, email) {
  const r = await (await fetch(s.base + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW }),
  })).json();
  assert.ok(r.token, JSON.stringify(r));
  return r;
}
async function waitFor(fn, what, tries = 60) {
  let last;
  for (let i = 0; i < tries; i++) { last = await fn(); if (last && last.ok) return last; await sleep(250); }
  throw new Error(`timed out waiting for ${what}: ${JSON.stringify(last)}`);
}

test('verify5-1: a child removed by the hub links again with a new code; self-unlink and a crash still recover', async () => {
  const hub = await boot('hub', { MESH_ACCEPT_ENROLLMENT: 'true' });
  let child = await boot('child', { MESH_ALLOW_UPLINK: 'true' });
  const h = await register(hub, 'admin@hub.local');
  const c = await register(child, 'admin@child.local');

  const link = async () => {
    const code = await api(hub.base, h.token, 'POST', '/api/mesh/pair/code', { capabilities: ['consumes-telemetry'], grant: ['health'] });
    assert.ok(code.body.code, JSON.stringify(code.body));
    const r = await api(child.base, c.token, 'POST', '/api/mesh/uplink',
      { parentUrl: hub.base, code: code.body.code, workspaceIds: [c.current_workspace_id], tlsVerify: false });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  // The hub's view of its child, and the child's view of its parent: both must say connected.
  const hubSees = async () => {
    const noc = await api(hub.base, h.token, 'GET', '/api/mesh/noc');
    const l = (noc.body.links || []).find((x) => x.direction === 'down');
    return { ok: !!l && l.state === 'connected', state: l && l.state };
  };
  const childSees = async () => {
    const noc = await api(child.base, c.token, 'GET', '/api/mesh/noc');
    const l = (noc.body.links || []).find((x) => x.direction === 'up');
    return { ok: !!l && l.state === 'connected', state: l && l.state, lastError: l && l.lastError };
  };
  const upEdge = async () => (await api(child.base, c.token, 'GET', '/api/mesh/uplink')).body.uplinks[0];
  const childNodeId = async () => {
    const noc = await api(hub.base, h.token, 'GET', '/api/mesh/noc');
    return (noc.body.links || []).find((x) => x.direction === 'down').from;
  };

  // 1. Link.
  await link();
  await waitFor(childSees, 'the first link to connect');
  await waitFor(hubSees, 'the hub to see the first link');

  // 2. The child unlinks itself, then links again.
  let r = await api(child.base, c.token, 'DELETE', `/api/mesh/uplink/${(await upEdge()).edgeId}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await link();
  await waitFor(childSees, 'the link after a self-unlink');
  await waitFor(hubSees, 'the hub to see the link after a self-unlink');

  // 3. The hub removes the child. The child is not told, so its row stays live.
  const nodeId = await childNodeId();
  r = await api(hub.base, h.token, 'DELETE', `/api/mesh/links/${nodeId}`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await waitFor(async () => { const s = await childSees(); return { ...s, ok: !s.ok }; }, 'the child to lose the link');

  // 4. Pair again with a new code: the link comes back, on the new token, without a restart.
  await link();
  await waitFor(childSees, 'the link after the hub removed the child');
  await waitFor(hubSees, 'the hub to see the link after it removed the child');
  const log = fs.readFileSync(path.join(TMP, 'child.log'), 'utf8');
  assert.match(log, /paired again; reconnecting with the new details/);

  // 5. A crash: SIGKILL and restart on the same data. It reconnects on its stored token.
  child.proc.kill('SIGKILL');
  await sleep(300);
  child = await boot('child', { MESH_ALLOW_UPLINK: 'true' });
  await waitFor(childSees, 'the link after a crash and restart');
  await waitFor(hubSees, 'the hub to see the link after a crash');
});
