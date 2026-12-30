'use strict';

/*
 * Who may call each write handler, asked at the server and not read off the page.
 *
 *   1. Every POST, PUT, PATCH and DELETE handler is in test/handler-classes.json, once. A new handler
 *      fails here until somebody says what it is.
 *   2. Signed out, everything that is not `public` is refused.
 *   3. A viewer is refused everything but `self` and `read`. Nothing answers a viewer with success, and
 *      a handler that looks at the request before the role is asked again with a request that is valid
 *      (LATE), so "400" is never taken for a refusal.
 *
 * The server is a throwaway one with real rows to act on. "Not found" counts as a refusal only when an admin
 * asking the same gets another answer; the handlers where nobody does are named, with the reason, in "unproven".
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');
const { writeHandlers } = require('./helpers/write-handlers');

const TABLE = JSON.parse(fs.readFileSync(path.join(__dirname, 'handler-classes.json'), 'utf8'));
const CLASSES = ['public', 'self', 'read', 'mutate', 'publish', 'privileged', 'administrative'];
const classOf = new Map(CLASSES.flatMap((c) => TABLE[c].map((k) => [k, c])));
const { handlers, unmounted, unread } = writeHandlers();
const keys = [...new Set(handlers.map((h) => `${h.method} ${h.path}`))];
const REFUSED = [401, 403, 404];

test('every write handler has exactly one class', () => {
  assert.deepEqual(unmounted, [], 'say where these files are mounted in test/helpers/write-handlers.js');
  assert.deepEqual(unread.filter((l) => !l.includes("router.all(['/Bulk', '/Me']")), [], 'write the path as one string, so it can be classified');
  assert.deepEqual(keys.filter((k) => !classOf.has(k)), [], 'add these to test/handler-classes.json');
  assert.deepEqual([...classOf.keys()].filter((k) => !keys.includes(k)), [], 'these no longer exist');
  assert.equal(classOf.size, CLASSES.reduce((n, c) => n + TABLE[c].length, 0), 'one class each');
  assert.ok(keys.length > 550, `only ${keys.length} handlers read`);
});

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-classes-'));
const LOG = path.join(DATA_DIR, 'server.log');
let proc, BASE, db, ip = 1;
const P = {}, ids = {};

/* Rows for a second or oddly named id in a path: "<handler path>" -> the path to ask. Filled in before(). */
const at = {};

async function send(who, key, body = {}, url = at[key.slice(key.indexOf(' ') + 1)] || null) {
  const [method, p] = key.split(' ');
  let first = true;
  const target = url || p.replace(/\{[^}]*\}/g, 'x').replace(/\$\{\w+\}/g, 'x').replace(/:(\w+)/g, (_m, name) => {
    const row = (/device/i.test(name) && ids.devices) || (first && ids[(p.match(/^\/api\/([a-z0-9-]+)/) || [])[1]]);
    first = false;
    return row || '00000000-0000-4000-8000-000000000000';
  });
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.${18 + (ip >> 16 & 1)}.${ip >> 8 & 255}.${ip++ & 255}` };
  if (who) { headers.Authorization = 'Bearer ' + P[who].token; headers['X-Workspace-Id'] = P.admin.ws; }
  const r = await fetch(BASE + target, { method: method === 'ALL' ? 'POST' : method, headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(15000) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, json, text };
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const fd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'), stdio: ['ignore', fd, fd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', MESH_ACCEPT_ENROLLMENT: '1', MESH_ALLOW_UPLINK: '1', PLUGINS_ENABLED: '1' },
  });
  let up = false;
  for (let i = 0; i < 160 && !up; i++) { try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ } if (!up) await new Promise((r) => setTimeout(r, 250)); }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  for (const name of ['admin', 'viewer']) {
    const r = await send(null, 'POST /api/auth/register', { email: `${name}@classes.test`, password: 'Passw0rd123', name });
    assert.equal(r.status, 201, r.text);
    P[name] = { token: r.json.token, id: r.json.user.id, ws: r.json.current_workspace_id };
  }
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(P.admin.ws, P.viewer.id);
  // Signed in to the shared workspace, not only asking for it: some routes go by the session alone.
  const sw = await send('viewer', 'POST /api/auth/switch-workspace', { workspace_id: P.admin.ws });
  assert.equal(sw.status, 200, sw.text);
  P.viewer.token = sw.json.token;
  ids.workspaces = P.admin.ws;
  ids.organizations = db.prepare('SELECT organization_id AS o FROM workspaces WHERE id = ?').get(P.admin.ws).o;
  ids.devices = crypto.randomUUID();
  db.prepare("INSERT INTO devices (id, user_id, workspace_id, name, status) VALUES (?, ?, ?, 'Lobby', 'offline')").run(ids.devices, P.admin.id, P.admin.ws);
  ids.second = crypto.randomUUID();
  db.prepare("INSERT INTO devices (id, user_id, workspace_id, name, status) VALUES (?, ?, ?, 'Hall', 'offline')").run(ids.second, P.admin.id, P.admin.ws);
  const make = async (seg, p, body) => {
    const r = await send('admin', `POST ${p}`, body);
    ids[seg] = r.json && (r.json.id || Object.values(r.json).map((v) => v && v.id).find(Boolean));
    assert.ok(ids[seg], `made a ${seg}: ${r.status} ${r.text.slice(0, 200)}`);
  };
  await make('playlists', '/api/playlists', { name: 'P' });
  await make('widgets', '/api/widgets', { name: 'W', widget_type: 'text', config: { html: 'x' } });
  await make('groups', '/api/groups', { name: 'G' });
  await make('layouts', '/api/layouts', { name: 'L', zones: [{ name: 'z', x_percent: 0, y_percent: 0, width_percent: 100, height_percent: 100 }] });
  await make('content', '/api/content/remote', { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', name: 'c' });
  await make('walls', '/api/walls', { name: 'V', grid_cols: 1, grid_rows: 1 });
  await make('folders', '/api/folders', { name: 'F' });
  await make('slide-decks', '/api/slide-decks', { name: 'S', doc: { slides: [] } });
  await make('schedules', '/api/schedules', { device_id: ids.devices, playlist_id: ids.playlists, start_time: '2027-01-01T08:00:00', end_time: '2027-01-01T09:00:00', title: 's' });
  await make('kiosk', '/api/kiosk', { name: 'k', config: {} });
  rows();
});
/* Rows for handlers that hide what they cannot find, so that "not found" can only mean "not yours". */
function rows() {
  const put = (table, row) => { const k = Object.keys(row); db.prepare(`INSERT INTO ${table} (${k}) VALUES (${k.map(() => '?')})`).run(...Object.values(row)); return row.id; };
  const id = () => crypto.randomUUID();
  const ws = P.admin.ws, org = ids.organizations, now = Math.floor(Date.now() / 1000);
  const folder = put('library_folders', { id: id(), workspace_id: ws, kind: 'widget', name: 'LF' });
  at['/api/library-folders/:kind/folders'] = '/api/library-folders/widget/folders';
  at['/api/library-folders/:kind/folders/:id'] = `/api/library-folders/widget/folders/${folder}`;
  at['/api/library-folders/:kind/move'] = '/api/library-folders/widget/move';
  const slot = put('corporate_slots', { id: id(), organization_id: org, playlist_id: ids.playlists, name: 'S' });
  const fill = put('corporate_slot_fills', { id: id(), slot_id: slot, workspace_id: ws, scope_kind: 'workspace', scope_id: ws, fill_playlist_id: ids.playlists });
  at['/api/corporate/slots/:id/fills'] = `/api/corporate/slots/${slot}/fills`;
  at['/api/corporate/fills/:id'] = `/api/corporate/fills/${fill}`;
  ids.queues = put('queues', { id: id(), workspace_id: ws, name: 'Q', public_token: id(), day: '2027-01-01' });
  ids.curbside = put('curbside_locations', { id: id(), workspace_id: ws, name: 'C', public_token: id(), day: '2027-01-01' });
  ids.assignments = db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order) VALUES (?, ?, 0)').run(ids.playlists, ids.content).lastInsertRowid;
  const sso = put('org_sso_providers', { id: id(), organization_id: org, slug: 'classes', name: 'I', issuer: 'https://idp.classes.test', client_id: 'c', email_domains: 'classes.test' });
  put('org_sso_domains', { id: id(), organization_id: org, provider_id: sso, domain: 'classes.test', token: 't' });
  const req = put('org_sso_only_requests', { id: id(), organization_id: org, requested_by: P.admin.id });
  const o = `/api/organizations/${org}`;
  at['/api/organizations/:orgId/sso/:id'] = `${o}/sso/${sso}`;
  at['/api/organizations/:orgId/sso/:id/test'] = `${o}/sso/${sso}/test`;
  at['/api/organizations/:orgId/sso/:id/domains/:domain/verify'] = `${o}/sso/${sso}/domains/classes.test/verify`;
  at['/api/organizations/:orgId/sso-only/removal-request/:id'] = `${o}/sso-only/removal-request/${req}`;
  at['/api/organizations/sso-only/removal-requests/:id/:decision'] = `/api/organizations/sso-only/removal-requests/${req}/reject`;
  at['/api/organizations/:orgId/members/:userId/email'] = `${o}/members/${P.viewer.id}/email`;
  const tok = put('scim_tokens', { id: id(), organization_id: org, token_hash: id(), prefix: 'x' });
  const grp = put('scim_groups', { id: id(), organization_id: org, display_name: 'G' });
  const map = put('scim_group_mappings', { id: id(), organization_id: org, group_id: grp, workspace_id: ws, role: 'workspace_viewer' });
  at['/api/organizations/:orgId/scim/tokens/:id'] = `${o}/scim/tokens/${tok}`;
  at['/api/organizations/:orgId/scim/mappings/:id'] = `${o}/scim/mappings/${map}`;
  const node = id();
  const ask = put('org_sso_only_requests', { id: id(), organization_id: org, requested_by: P.admin.id });
  at['/api/organizations/sso-only/removal-requests/:id/:decision'] = `/api/organizations/sso-only/removal-requests/${ask}/reject`;
  ids.group = grp; ids.node = node;
  ids.fonts = put('custom_fonts', { id: id(), workspace_id: ws, name: 'F', css_family: 'F', filepath: 'none.woff2', format: 'woff2', file_size: 1, created_at: now });
  at['/api/transitions/custom/:id'] = `/api/transitions/custom/${put('custom_shaders', { id: id(), workspace_id: ws, shader_id: 'classes', name: 'T', source: 'x', created_at: now })}`;
  at['/api/queues/:id/${name}'] = `/api/queues/${ids.queues}/next`;
  at['/api/curbside/:id/${name}'] = `/api/curbside/${ids.curbside}/ack`;
  put('mesh_clients', { id: 'mc', name: 'M', created_at: now });
  put('mesh_edges', { id: id(), peer_node_id: node, direction: 'down', transport_direction: 'they-dial', client_id: 'mc', created_at: now });
  for (const x of ['write/:nodeId', 'content/:nodeId', 'content/:nodeId/purge']) at['/api/mesh/' + x] = '/api/mesh/' + x.replace(':nodeId', node);
  const camera = put('content', { id: id(), user_id: P.admin.id, workspace_id: ws, filename: 'cam', filepath: '', mime_type: 'video/rtsp', remote_url: 'rtsp://127.0.0.1:9/x', onvif: JSON.stringify({ xaddr: 'http://127.0.0.1:9/onvif', username: 'u', profile_token: 'p', ptz: true }) });
  for (const x of ['refresh', 'snapshot', 'ptz']) at[`/api/onvif/cameras/:id/${x}`] = `/api/onvif/cameras/${camera}/${x}`;
  const job = put('org_imports', { id: id(), organization_id: org, requested_by: P.admin.id, source: 'upload', status: 'receiving' });
  ids['org-import'] = job;
  at['/api/org-import/jobs/:id/screens/:deviceId/pair'] = `/api/org-import/jobs/${job}/screens/${ids.devices}/pair`;
  for (const x of ['', '/multi', '/spotlight', '/guest']) at['/api/screen-share/devices/:id' + x] = `/api/screen-share/devices/${ids.devices}${x}`;
  at['/api/screen-share/devices/:id/presenters/:shareId'] = `/api/screen-share/devices/${ids.devices}/presenters/${id()}`;
  at['/api/screen-share/workspace/:wsId'] = `/api/screen-share/workspace/${ws}`;
  const snooze = put('os_risk_snoozes', { id: id(), organization_id: org, days: 7, reason: 'r', created_by_name: 'a', created_at: now, expires_at: now + 86400 });
  at['/api/os-updates/risk/snoozes/:id'] = `/api/os-updates/risk/snoozes/${snooze}`;
}
after(async () => {
  try { db.close(); } catch { /* */ }
  if (proc) await new Promise((r) => { proc.once('exit', r); proc.kill('SIGKILL'); });
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('signed out: everything that is not public is refused', { timeout: 180000 }, async () => {
  const open = [];
  for (const k of keys) {
    if (classOf.get(k) === 'public') continue;
    const r = await send(null, k);
    if (!REFUSED.includes(r.status)) open.push(`${r.status} ${k} ${r.text.slice(0, 80)}`);
  }
  assert.deepEqual(open, []);
});

/* Handlers that look at the request before the role: a request that gets past that, and must still be refused. */
const LATE = () => ({
  'POST /api/schedules': { device_id: ids.devices, playlist_id: ids.playlists, start_time: '2027-02-01T08:00:00', end_time: '2027-02-01T09:00:00', title: 'v' },
  'POST /api/layouts': { name: 'v', zones: [] },
  'PUT /api/os-updates/workspace': { os_update_policy: 'notify' },
  'POST /api/os-updates/risk/snoozes': { scope: 'organization', days: 7, reason: 'because of this' },
  'POST /api/screen-share/shares': { device_ids: [ids.devices] },
  'POST /api/devices/move-workspace': { device_ids: [ids.devices], workspace_id: P.viewer.ws },
  'POST /api/devices/config-copy': { mode: 'copy', from_device_id: ids.devices, to_device_id: ids.second, fields: ['name'] },
  'POST /api/corporate/slots/:id/fills': { scope_kind: 'workspace', scope_id: P.admin.ws },
  'POST /api/organizations/:orgId/scim/mappings': { group_id: ids.group, workspace_id: P.admin.ws, role: 'workspace_viewer' },
  'POST /api/content/batch/delete': { ids: [ids.content] },
  'POST /api/content/batch/move': { ids: [ids.content], folder_id: ids.folders },
  'POST /api/content/batch/tags': { ids: [ids.content], add: ['v'], remove: [] },
  'POST /api/content/tags/rename': { from: 'a', to: 'b' },
  'POST /api/status/import': { format: 'screentinker-export-v3', version: 3, playlists: [{ id: 'p1', name: 'v' }] },
  'POST /api/admin/users': { email: 'new@classes.test', name: 'n', password: 'Passw0rd123', workspaceId: P.admin.ws, role: 'workspace_viewer' },
});

/* Handlers that need a payment or AI provider, or a live share, behind them. Their suites have a stand-in, ask as a viewer, and
 * are required by the gate themselves, so they cannot go missing without the gate failing. */
const ELSEWHERE = {
  'POST /api/stripe/checkout': 'stripe-checkout-owner-only.test.js',
  'POST /api/stripe/portal': 'org-payment.test.js',
  'POST /api/ai/hosted/checkout': 'ai-credits.test.js',
  'DELETE /api/screen-share/shares/:shareId': 'screen-share-multi.test.js',   // needs a share that is running
};

/* Handlers that answer 200 and decide for each target: every target must be refused. */
const PER_TARGET = () => ({ 'POST /api/mesh/content': { targets: [{ node_id: ids.node, workspace_id: P.admin.ws }], content_ids: [ids.content] } });

test('a viewer is refused every handler that is not their own account or a read', { timeout: 180000 }, async () => {
  const open = [], hidden = [];
  const late = LATE(), per = PER_TARGET();
  const required = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'security-gate.json'), 'utf8')).areas.flatMap((a) => Object.keys(a.suites)));
  for (const f of Object.values(ELSEWHERE)) assert.ok(required.has(f), `${f} must be a required suite`);
  for (const k of keys) {
    const c = classOf.get(k);
    if (['public', 'self', 'read'].includes(c) || ELSEWHERE[k]) continue;
    const r = await send('viewer', k, per[k] || late[k] || {});
    if (per[k]) {
      const each = (r.json && r.json.results) || [];
      if (!REFUSED.includes(r.status) && !(each.length && each.every((t) => t.ok === false))) open.push(`${r.status} ${k} ${r.text.slice(0, 160)}`);
      continue;
    }
    if (!REFUSED.includes(r.status)) open.push(`${r.status} ${k} ${r.text.slice(0, 120)}`);
    if (r.status === 404) hidden.push({ k, text: r.text });
  }
  assert.deepEqual(open, [], 'a viewer got past the access check');
  /*
   * "Not found" is a refusal only when there is something to find. So the workspace's admin (here also
   * the platform's) asks the same: any other answer, a different "not found" included, proves the row or the feature is there and was kept from the
   * viewer. What nobody can find proves nothing, is named in `unproven` with the reason, and a new one
   * fails. Deleting comes last, so one control does not take away the next one's row.
   */
  const unproven = [];
  for (const { k, text } of hidden.sort((a, b) => a.k.startsWith('DELETE') - b.k.startsWith('DELETE'))) {
    const r = await send('admin', k, late[k] || {});
    if (r.status === 404 && r.text === text) unproven.push(k);
  }
  console.log(`# ${hidden.length} of ${keys.length} hidden from a viewer; ${hidden.length - unproven.length} proven by the admin's answer, ${unproven.length} inconclusive`);
  assert.deepEqual(unproven.sort(), Object.keys(TABLE.unproven).sort(), 'make the row in rows(), or name the handler and the reason in handler-classes.json "unproven"');
});
