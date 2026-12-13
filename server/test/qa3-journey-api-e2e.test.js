'use strict';

/*
 * QA pass 3, novice journey: the server halves of the fixes, against a real server.
 *
 *   - journey-f2: "Raise an emergency alert" from the dashboard runs the emergency hook machinery
 *     (GET /api/automation/emergency, POST /emergency/raise, POST /emergency/end), and only for a
 *     workspace admin.
 *   - journey-f18: a hook's Test answers counts, so the dashboard can word it.
 *   - journey-f1: GET /api/auth/invite-preview/:id says who invited whom to what, and nothing for an
 *     unknown id.
 *   - journey-f4: with DISABLE_REGISTRATION=true an invited address can still sign up with the
 *     invite's id, and nobody else can.
 *   - journey-f14: /me says whether the install was ever upgraded and when the account was made.
 *   - journey-f19: the proof-of-play report names the wall on its leader's row.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { startServer } = require('./helpers/web-player-e2e');

let srv, closed;

async function raw(base, method, p, { token, body } = {}) {
  const r = await fetch(base + '/api' + p, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}
async function signUp(base, email, extra = {}) {
  return raw(base, 'POST', '/auth/register', { body: { email, password: 'Passw0rd123', ...extra } });
}
const rand = () => crypto.randomBytes(3).toString('hex');

before(async () => {
  srv = await startServer('qa3-api');
  closed = await startServer('qa3-api-closed', { DISABLE_REGISTRATION: 'true' });
});
after(() => { if (srv) srv.stop(); if (closed) closed.stop(); });

test('raise an emergency alert from the dashboard, see it live, end it', { timeout: 60000 }, async () => {
  await srv.webPlayerDisplay('Lobby');
  await srv.webPlayerDisplay('Kitchen');
  const before0 = await srv.api('GET', '/automation/emergency');
  assert.deepEqual(before0.live, []);
  assert.equal(before0.can_raise, true);

  const empty = await raw(srv.base, 'POST', '/automation/emergency/raise', { token: srv.token, body: { headline: '  ' } });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.code, 'EMERGENCY_EMPTY');

  const r = await srv.api('POST', '/automation/emergency/raise', { headline: 'Evacuate', message: 'Use the stairs' });
  assert.equal(r.ok, true);
  assert.equal(r.raised, 1);
  assert.equal(r.screens, 2, 'every screen in the workspace');
  // A real hook row, shown on the Automation page.
  const hooks = await srv.api('GET', '/automation');
  const list = Array.isArray(hooks) ? hooks : (hooks.hooks || []);
  const mine = list.find((h) => h.id === r.hook_id);
  assert.ok(mine, 'the dashboard hook is listed on the Automation page');
  assert.equal(mine.kind, 'emergency');

  const live = await srv.api('GET', '/automation/emergency');
  assert.equal(live.live.length, 1);
  assert.equal(live.live[0].headline, 'Evacuate');
  assert.equal(live.screens, 2);

  // A second alert reuses the same hook.
  const r2 = await srv.api('POST', '/automation/emergency/raise', { headline: 'Gas leak' });
  assert.equal(r2.hook_id, r.hook_id);
  assert.equal((await srv.api('GET', '/automation/emergency')).live.length, 2);

  const end = await srv.api('POST', '/automation/emergency/end', {});
  assert.equal(end.ended, 2);
  assert.deepEqual((await srv.api('GET', '/automation/emergency')).live, []);
});

test('a hook test answers counts the dashboard can word (not only the English log line)', { timeout: 60000 }, async () => {
  const h = await srv.api('POST', '/automation', { name: 'Fire panel', kind: 'emergency', config: { scopes: [{ scope_kind: 'workspace' }] } });
  const r = await srv.api('POST', `/automation/${h.id}/test`, { body: { id: 't1', headline: 'Probealarm', message: 'Nur ein Test' } });
  assert.equal(r.ok, true);
  assert.equal(r.raised, 1);
  assert.equal(r.cleared, 0);
  assert.ok(r.screens >= 1);
  assert.equal(typeof r.outcome, 'string');
  const live = await srv.api('GET', '/automation/emergency');
  assert.ok(live.live.some((a) => a.headline === 'Probealarm'), 'the sample body sent by the dashboard is what shows');
  await srv.api('POST', '/automation/emergency/end', {});
});

test('only a workspace admin may raise or end; an editor sees what is live', { timeout: 60000 }, async () => {
  const me = await srv.api('GET', '/auth/me');
  const email = `ed${rand()}@x.test`;
  let tok = (await signUp(srv.base, email)).body.token;
  const inv = await srv.api('POST', `/workspaces/${me.current_workspace_id}/invites`, { email, role: 'workspace_editor' });
  assert.equal((await raw(srv.base, 'POST', `/auth/accept-invite/${inv.id}`, { token: tok })).status, 200);
  const sw = await raw(srv.base, 'POST', '/auth/switch-workspace', { token: tok, body: { workspace_id: me.current_workspace_id } });
  if (sw.body && sw.body.token) tok = sw.body.token;
  const g = await raw(srv.base, 'GET', '/automation/emergency', { token: tok });
  assert.equal(g.status, 200);
  assert.equal(g.body.can_raise, false);
  assert.equal((await raw(srv.base, 'POST', '/automation/emergency/raise', { token: tok, body: { headline: 'x' } })).status, 403);
  assert.equal((await raw(srv.base, 'POST', '/automation/emergency/end', { token: tok, body: {} })).status, 403);
});

test('invite preview: who invited you to what, for the invite link only', { timeout: 60000 }, async () => {
  const me = await srv.api('GET', '/auth/me');
  await srv.api('PUT', '/auth/me', { name: 'Alex Admin' });
  const email = `new${rand()}@x.test`;
  const inv = await srv.api('POST', `/workspaces/${me.current_workspace_id}/invites`, { email, role: 'workspace_editor' });
  const p = await raw(srv.base, 'GET', `/auth/invite-preview/${inv.id}`);
  assert.equal(p.status, 200);
  assert.equal(p.body.email, email);
  assert.equal(p.body.role, 'workspace_editor');
  assert.equal(p.body.invited_by, 'Alex Admin');
  assert.ok(p.body.workspace_name);
  assert.equal('has_account' in p.body, false, 'never says whether the address has an account');
  assert.equal((await raw(srv.base, 'GET', `/auth/invite-preview/${crypto.randomUUID()}`)).status, 404);
});

test('sign-up off: an invited address can still register from its invite; nobody else can', { timeout: 60000 }, async () => {
  const me = await closed.api('GET', '/auth/me');
  const email = `inv${rand()}@x.test`;
  const inv = await closed.api('POST', `/workspaces/${me.current_workspace_id}/invites`, { email, role: 'workspace_editor' });
  // (The register limiter allows 5 a minute per IP, the server's own first sign-up included.)
  assert.equal((await signUp(closed.base, email)).status, 403, 'public sign-up stays off, even for the invited address without the invite id');
  assert.equal((await signUp(closed.base, `other${rand()}@x.test`, { invite_id: inv.id })).status, 403, 'the invite id for another address');
  assert.equal((await signUp(closed.base, email, { invite_id: { $ne: 1 } })).status, 403, 'a non-string id');
  const ok = await signUp(closed.base, email, { invite_id: inv.id });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.ok(ok.body.token);
  assert.equal((await raw(closed.base, 'POST', `/auth/accept-invite/${inv.id}`, { token: ok.body.token })).status, 200);
  // And the platform notice reads this: registration_enabled is false here, true on the open server.
  assert.equal((await raw(closed.base, 'GET', '/auth/config')).body.registration_enabled, false);
  assert.equal((await raw(srv.base, 'GET', '/auth/config')).body.registration_enabled, true);
});

test('/me says whether this install was ever upgraded, and when the account was made', async () => {
  const me = await srv.api('GET', '/auth/me');
  assert.equal(me.install_upgraded, false, 'a fresh install');
  assert.ok(Number(me.account_created_at) > 1700000000);
});

test("proof of play names the wall on its leader's row", { timeout: 60000 }, async () => {
  const a = await srv.webPlayerDisplay('Wall A');
  const b = await srv.webPlayerDisplay('Wall B');
  const w = await srv.api('POST', '/walls', { name: 'Window wall' });
  const wallId = w.id || (w.wall && w.wall.id);
  await srv.api('PUT', `/walls/${wallId}/devices`, { devices: [{ device_id: a.id, grid_col: 0, grid_row: 0 }, { device_id: b.id, grid_col: 1, grid_row: 0 }] });
  await srv.api('PUT', `/walls/${wallId}`, { leader_device_id: a.id });
  const me = await srv.api('GET', '/auth/me');
  // A play the leader logged (the server process has the database open in WAL mode).
  const Database = require(path.join(__dirname, '..', 'node_modules', 'better-sqlite3'));
  const db = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO play_logs (device_id, workspace_id, content_name, started_at, ended_at, duration_sec, completed)
                VALUES (?, ?, 'promo.mp4', ?, ?, 30, 1)`).run(a.id, me.current_workspace_id, now - 120, now - 90);
  } finally { db.close(); }
  const r = await srv.api('GET', '/reports/summary');
  const lead = r.by_device.find((d) => d.device_id === a.id);
  assert.ok(lead, JSON.stringify(r.by_device));
  assert.deepEqual(lead.wall, { name: 'Window wall', panels: 2 });
});
