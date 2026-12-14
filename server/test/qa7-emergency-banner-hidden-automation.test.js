'use strict';

/*
 * QA pass 7 (fresh7-3 and a friction item): THE SCREENS PAGE SAYS WHEN AN EMERGENCY IS LIVE, FOR
 * EVERYONE WHO SEES SCREENS.
 *
 * A store manager whose member group hid Automation saw no "Emergency alert live" banner while an
 * evacuation drill was on their screens: the banner reads GET /api/automation/emergency, and hiding
 * the Automation page 404s that whole mount (lib/page-access.js). And an alert a CAP feed raised
 * was shown nowhere on the Screens page. The invariant:
 *   - GET /api/automation/emergency answers for a person with Automation hidden, with can_raise
 *     false; raising and ending (and every other Automation path) still answer 404 for them;
 *   - the answer lists a CAP feed's live alerts (cap_live, cap_screens) apart from the hook alerts
 *     End now ends.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa7em-' + crypto.randomBytes(4).toString('hex'));

const { db } = require('../db/database');
const pageAccess = require('../lib/page-access');
const router = require('../routes/automation');

const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
let server, base, ws, dana, sam, feedId;
function person(name) {
  const id = rid(name);
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_verified) VALUES (?, ?, ?, 'x', 'local', 'user', 'free', 1)`).run(id, `${id}@t.local`, name);
  return id;
}
const call = (method, p, user, body) => fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': user }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

before(async () => {
  dana = person('dana'); sam = person('sam');
  const org = rid('org'); ws = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'Brewline', dana);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(ws, org, 'Downtown');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(ws, dana);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(ws, sam);
  const hidden = Object.keys(pageAccess.CORE_PAGES).filter((p) => !['dashboard', 'reports'].includes(p));
  const g = rid('grp');
  db.prepare('INSERT INTO member_groups (id, workspace_id, name, hidden_pages) VALUES (?, ?, ?, ?)').run(g, ws, 'Store managers', JSON.stringify(hidden));
  db.prepare('INSERT INTO member_group_members (group_id, user_id) VALUES (?, ?)').run(g, sam);
  // Two screens; a CAP feed covering the workspace with one live Extreme warning.
  for (const n of ['A', 'B']) db.prepare("INSERT INTO devices (id, name, status, user_id, workspace_id) VALUES (?, ?, 'online', ?, ?)").run(rid('d'), n, dana, ws);
  feedId = rid('feed');
  db.prepare("INSERT INTO cap_feeds (id, workspace_id, user_id, name, url, min_severity) VALUES (?, ?, ?, 'NWS Springfield', 'https://example.com/cap.xml', 'Severe')").run(feedId, ws, dana);
  db.prepare("INSERT INTO cap_feed_scopes (feed_id, scope_kind, scope_id) VALUES (?, 'workspace', ?)").run(feedId, ws);
  const now = new Date();
  const alert = { status: 'Actual', msgType: 'Alert', severity: 'Extreme', headline: 'Tornado warning', description: 'Take shelter now', sent: now.toISOString(), expires: new Date(now.getTime() + 3600e3).toISOString() };
  db.prepare("INSERT INTO cap_alerts (feed_id, akey, data, first_seen, last_seen) VALUES (?, 'k1', ?, strftime('%s','now'), strftime('%s','now'))").run(feedId, JSON.stringify(alert));

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.headers['x-test-user'] || '');
    if (!u) return res.status(401).json({ error: 'no test user' });
    req.user = u; req.workspaceId = ws;
    req.workspaceRole = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(ws, u.id).role;
    req.orgRole = null; req.actingAs = false;
    next();
  });
  app.use('/api/automation', pageAccess.mountGate('/api/automation'), router);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); });

test('fresh7-3: with Automation hidden, the live-emergency status still answers; raise, end and hooks do not', async () => {
  const st = await call('GET', '/api/automation/emergency', sam);
  assert.equal(st.status, 200, JSON.stringify(st.body));
  assert.equal(st.body.can_raise, false, 'nothing to raise from here');
  assert.ok(Array.isArray(st.body.live));
  assert.equal((await call('POST', '/api/automation/emergency/raise', sam, { headline: 'x' })).status, 404);
  assert.equal((await call('POST', '/api/automation/emergency/end', sam, {})).status, 404);
  assert.equal((await call('GET', '/api/automation', sam)).status, 404, 'the Automation page\'s own reads stay hidden');
  assert.equal((await call('GET', '/api/automation/emergency/raise', sam)).status, 404, 'only the exact status path is open');
  // Dana (no group) still may raise.
  assert.equal((await call('GET', '/api/automation/emergency', dana)).body.can_raise, true);
});

test('friction: a CAP feed\'s live alert is in the status, apart from the hook alerts', async () => {
  for (const who of [sam, dana]) {
    const st = (await call('GET', '/api/automation/emergency', who)).body;
    assert.equal(st.cap_screens, 2);
    assert.deepEqual(st.cap_live.map((a) => [a.feed_name, a.headline, a.severity]), [['NWS Springfield', 'Tornado warning', 'Extreme']]);
    assert.equal(st.live.length, 0, 'End now has nothing of its own to end');
  }
});
