'use strict';

/*
 * QA pass 5 (fresh eyes, friction): an organization-wide drill had to be raised three times (once per
 * workspace, switching workspace each time) and ended three times. An organization owner or admin
 * raises one alert in EVERY workspace of the organization (POST /automation/emergency/raise with
 * organization: true) and ends it the same way, through the same per-workspace machinery. A workspace
 * admin who is not an organization admin is refused the organization-wide form.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer } = require('./helpers/web-player-e2e');

let srv;
async function raw(method, p, { token = srv.token, body, ws } = {}) {
  const r = await fetch(srv.base + '/api' + p, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(ws ? { 'X-Workspace-Id': ws } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}

before(async () => { srv = await startServer('qa5-drill'); });
after(() => { if (srv) srv.stop(); });

test('an organization admin raises one drill in every workspace, sees it, and ends it everywhere', { timeout: 90000 }, async () => {
  const me = await srv.api('GET', '/auth/me');
  const ws1 = me.current_workspace_id;
  const ws2 = (await srv.api('POST', '/workspaces', { name: 'Office Lobby' })).id;
  const ws3 = (await srv.api('POST', '/workspaces', { name: 'Bistro' })).id;
  assert.ok(ws2 && ws3);
  await srv.webPlayerDisplay('Shop window');
  for (const [ws, name] of [[ws2, 'Reception'], [ws3, 'Menu board']]) {
    const r = await raw('POST', '/devices/web-player', { body: { name }, ws });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }

  const g = await raw('GET', '/automation/emergency');
  assert.equal(g.body.can_raise_org, true);
  assert.equal(g.body.org_workspaces, 3);

  const r = await raw('POST', '/automation/emergency/raise', { body: { headline: 'Fire drill', organization: true } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.organization, true);
  assert.equal(r.body.workspaces.length, 3);
  assert.ok(r.body.workspaces.every((w) => w.ok), JSON.stringify(r.body.workspaces));
  assert.equal(r.body.screens, 3, 'one screen in each workspace');
  for (const ws of [ws1, ws2, ws3]) {
    const live = await raw('GET', '/automation/emergency', { ws });
    assert.equal(live.body.live.length, 1, ws);
    assert.equal(live.body.live[0].headline, 'Fire drill');
  }
  assert.deepEqual((await raw('GET', '/automation/emergency')).body.org_live, { workspaces: 3, screens: 3 });

  // Ending in one workspace leaves the others; ending org-wide ends the rest.
  assert.equal((await raw('POST', '/automation/emergency/end', { body: {}, ws: ws2 })).body.ended, 1);
  assert.equal((await raw('GET', '/automation/emergency', { ws: ws3 })).body.live.length, 1);
  const end = await raw('POST', '/automation/emergency/end', { body: { organization: true } });
  assert.equal(end.status, 200, JSON.stringify(end.body));
  assert.equal(end.body.ended, 2);
  for (const ws of [ws1, ws2, ws3]) assert.deepEqual((await raw('GET', '/automation/emergency', { ws })).body.live, []);
});

test('a workspace admin who is not an organization admin cannot raise or end organization-wide', { timeout: 60000 }, async () => {
  const me = await srv.api('GET', '/auth/me');
  const email = `wa${crypto.randomBytes(3).toString('hex')}@x.test`;
  let tok = (await (await fetch(srv.base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Passw0rd123' }) })).json()).token;
  const inv = await srv.api('POST', `/workspaces/${me.current_workspace_id}/invites`, { email, role: 'workspace_admin' });
  assert.equal((await raw('POST', `/auth/accept-invite/${inv.id}`, { token: tok })).status, 200);
  const sw = await raw('POST', '/auth/switch-workspace', { token: tok, body: { workspace_id: me.current_workspace_id } });
  if (sw.body && sw.body.token) tok = sw.body.token;
  const g = await raw('GET', '/automation/emergency', { token: tok });
  assert.equal(g.status, 200);
  assert.equal(g.body.can_raise, true);
  assert.ok(!g.body.can_raise_org);
  const r = await raw('POST', '/automation/emergency/raise', { token: tok, body: { headline: 'x', organization: true } });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'EMERGENCY_ORG_ADMIN_REQUIRED');
  assert.equal((await raw('POST', '/automation/emergency/end', { token: tok, body: { organization: true } })).status, 403);
  assert.deepEqual((await raw('GET', '/automation/emergency')).body.live, [], 'nothing was raised');
});
