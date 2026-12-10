'use strict';

/*
 * The calendar widget (#1002) against a real server process: a widget shows its OWN workspace's
 * iCal sources (never another org's of the same slug), its page is sandboxed and private with every
 * event escaped, a calendar change moves the widget's revision, internal addresses are refused for a
 * calendar, and a read-only member never sees a private calendar address.
 *
 * Inline ICS only: no test here reaches the network.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { freePort } = require('./helpers/free-port');

const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'st-cal-e2e-'));
const DATA_DIR = path.join(TMP, 'data');
const PRIVATE_KEY = 'private-' + crypto.randomBytes(8).toString('hex');
let BASE;
let proc;
let sqlite;
const U = {};
const DS = {};
const W = {};

async function api(who, method, p, body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (who && who.token) headers.Authorization = `Bearer ${who.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json, headers: r.headers };
}

// An ICS whose events are tomorrow, so the source keeps them whatever the time of day.
function ics(title) {
  const d = new Date(Date.now() + 86400000);
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ST test//EN',
    'BEGIN:VEVENT', 'UID:e1', `SUMMARY:${esc(title)}`, 'LOCATION:Kitchen', `DTSTART:${ymd}T150000Z`, `DTEND:${ymd}T160000Z`, 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:e2', 'SUMMARY:Pizza night', `DTSTART;VALUE=DATE:${ymd}`, 'END:VEVENT',
    'END:VCALENDAR'].join('\r\n');
}

async function waitSynced(id, sinceSec = 0) {
  for (let i = 0; i < 60; i++) {
    const row = sqlite.prepare('SELECT last_status, last_fetched_at FROM data_sources WHERE id = ?').get(id);
    if (row && row.last_status === 'ok' && row.last_fetched_at >= sinceSec) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('data source did not sync');
}

const EVIL = '</script><img src=x onerror=alert(1)> A-ONLY-EVENT';

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const logFd = fs.openSync(path.join(TMP, 'server.log'), 'w');
  const env = { ...process.env };
  delete env.DISABLE_REGISTRATION;
  Object.assign(env, { DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test', JWT_SECRET: 'cal-e2e-' + crypto.randomBytes(8).toString('hex') });
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot; see ' + path.join(TMP, 'server.log'));

  let n = 0;
  const reg = async (email, createOrg) => {
    const r = await api(null, 'POST', '/api/auth/register', { email, password: 'Passw0rd123!', createOrg }, { 'X-Forwarded-For': `192.0.2.${++n}` });
    assert.equal(r.status, 201, `register ${email}: ${r.text}`);
    return { token: r.json.token, id: r.json.user.id, ws: r.json.current_workspace_id };
  };
  U.admin = await reg('admin@cal.local', true);
  U.a = await reg('owner-a@cal.local', true);
  U.b = await reg('owner-b@cal.local', true);
  U.viewerA = await reg('viewer-a@cal.local', false);

  const { Database } = require('../db/sqlite-driver');
  sqlite = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  sqlite.pragma('busy_timeout = 5000');
  sqlite.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(U.a.ws, U.viewerA.id);

  let r = await api(U.a, 'POST', '/api/data-sources', { name: 'Family', slug: 'family', type: 'ical', config: { ics_data: ics(EVIL), lookahead_days: 30, max_events: 200 } });
  assert.equal(r.status, 201, r.text); DS.a = r.json.id;
  r = await api(U.b, 'POST', '/api/data-sources', { name: 'Family', slug: 'family', type: 'ical', config: { ics_data: ics('B-ONLY-EVENT'), lookahead_days: 30 } });
  assert.equal(r.status, 201, r.text); DS.b = r.json.id;
  await waitSynced(DS.a);
  await waitSynced(DS.b);
});

after(() => {
  try { if (proc) proc.kill('SIGKILL'); } catch { /* */ }
  try { if (sqlite) sqlite.close(); } catch { /* */ }
  if (!process.env.KEEP_TMP) { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } }
});

test('a calendar widget renders its own workspace\'s events, escaped, in a sandboxed private page', async () => {
  const r = await api(U.a, 'POST', '/api/widgets', { widget_type: 'calendar', name: 'Kitchen', config: {
    sources: [{ slug: 'family', color: 'red;}</style><script>alert(1)</script>', countdown: false, extra: 'dropped' }],
    countdown_keywords: 'pizza', days: 3, junk: 'x',
  } });
  assert.equal(r.status, 201, r.text);
  W.a = r.json.id;
  const stored = JSON.parse(r.json.config);
  assert.deepEqual(Object.keys(stored.sources[0]).sort(), ['color', 'countdown', 'name', 'slug']);
  assert.match(stored.sources[0].color, /^#[0-9a-f]{6}$/);
  assert.equal(stored.junk, undefined, 'stored cleaned');

  const page = await api(null, 'GET', `/api/widgets/${W.a}/render?rev=1`);
  assert.equal(page.status, 200);
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /sandbox allow-scripts/);
  assert.doesNotMatch(csp, /allow-same-origin|connect-src/);
  assert.match(page.headers.get('cache-control'), /^private/);
  assert.match(page.text, /A-ONLY-EVENT/);
  // The title is in the page only inside the JSON block, with < > escaped: no markup can form.
  for (const bad of ['<img', '</style><script>', '<script>alert']) assert.ok(!page.text.includes(bad), bad);
  assert.doesNotMatch(page.text, /B-ONLY-EVENT/);
  const data = JSON.parse(/id="cal-data">([\s\S]*?)<\/script>/.exec(page.text)[1]);
  assert.equal(data.ev.find((e) => /A-ONLY/.test(e.t)).t, EVIL);
  assert.equal(data.ev.find((e) => e.t === 'Pizza night').k, 1, 'countdown keyword');
  // The calendar's address (here the ICS itself) never reaches the page.
  assert.doesNotMatch(page.text, /BEGIN:VCALENDAR|ics_data/);
});

test('the same slug in another organization shows that organization\'s calendar only, and A\'s widget is refused to B', async () => {
  const r = await api(U.b, 'POST', '/api/widgets', { widget_type: 'calendar', name: 'B', config: { sources: [{ slug: 'family' }] } });
  assert.equal(r.status, 201, r.text);
  const page = await api(null, 'GET', `/api/widgets/${r.json.id}/render`);
  assert.match(page.text, /B-ONLY-EVENT/);
  assert.doesNotMatch(page.text, /A-ONLY-EVENT/);
  // Refused like every widget of another workspace: "not found", as for an unknown id, and nothing leaks.
  for (const [m, body] of [['GET'], ['PUT', { config: { sources: [] } }]]) {
    const x = await api(U.b, m, `/api/widgets/${W.a}`, body);
    assert.equal(x.status, 404, `${m}: ${x.status}`);
    assert.doesNotMatch(x.text, /A-ONLY-EVENT|family/);
  }
  // The editor's preview reads the caller's own workspace too.
  const pv = await api(U.b, 'POST', '/api/widgets/preview', { widget_type: 'calendar', config: { sources: [{ slug: 'family' }] } });
  assert.equal(pv.status, 200);
  assert.match(pv.text, /B-ONLY-EVENT/);
  assert.doesNotMatch(pv.text, /A-ONLY-EVENT/);
});

test('a calendar change moves the widget\'s revision; an unchanged sync does not', async () => {
  // A sync labels events "Today" / "Tomorrow", so two syncs either side of midnight really do
  // differ (CI once ran this at 00:00:00 UTC). Sync once to catch up, then compare a second sync
  // straight after; if a midnight still falls between the two, try once more. A sync that always
  // reports a change still fails.
  let before;
  let r;
  for (let attempt = 0; attempt < 2; attempt++) {
    r = await api(U.a, 'POST', `/api/data-sources/${DS.a}/refresh`);
    assert.equal(r.status, 200, r.text);
    before = sqlite.prepare('SELECT updated_at FROM widgets WHERE id = ?').get(W.a).updated_at;
    r = await api(U.a, 'POST', `/api/data-sources/${DS.a}/refresh`);
    assert.equal(r.status, 200, r.text);
    if (r.json.changed === false) break;
  }
  assert.equal(r.json.changed, false);
  assert.equal(sqlite.prepare('SELECT updated_at FROM widgets WHERE id = ?').get(W.a).updated_at, before);
  // Back-date so the bump is visible within the same second.
  sqlite.prepare('UPDATE widgets SET updated_at = updated_at - 100 WHERE id = ?').run(W.a);
  const old = before - 100;
  r = await api(U.a, 'PUT', `/api/data-sources/${DS.a}`, { config: { ics_data: ics('Changed event A-ONLY-EVENT'), lookahead_days: 30, max_events: 200 } });
  assert.equal(r.status, 200, r.text);
  r = await api(U.a, 'POST', `/api/data-sources/${DS.a}/refresh`);
  assert.equal(r.status, 200, r.text);
  assert.ok(sqlite.prepare('SELECT updated_at FROM widgets WHERE id = ?').get(W.a).updated_at > old, 'rev moved');
  const page = await api(null, 'GET', `/api/widgets/${W.a}/render`);
  assert.match(page.text, /Changed event/);
});

test('a calendar at an internal address is refused', async () => {
  for (const url of ['http://127.0.0.1/cal.ics', 'webcal://169.254.169.254/latest/meta-data', 'http://10.0.0.5/x.ics', 'http://[::1]/x.ics', 'file:///etc/passwd']) {
    const r = await api(U.a, 'POST', '/api/data-sources', { name: 'Bad', type: 'ical', config: { url } });
    assert.equal(r.status, 400, `${url}: ${r.text}`);
    const t = await api(U.a, 'POST', '/api/data-sources/test', { type: 'ical', config: { url } });
    assert.ok(t.status === 400 || t.status === 422, `${url} test: ${t.status}`);
    assert.doesNotMatch(t.text, /ECONNREFUSED|127\.0\.0\.1:|169\.254/);
  }
});

test('a read-only member sees the calendar\'s host, never its private address; a viewer cannot add one', async () => {
  const url = `https://calendar.example.com/calendar/ical/family%40example.com/${PRIVATE_KEY}/basic.ics`;
  let r = await api(U.a, 'POST', '/api/data-sources', { name: 'Secret family', type: 'ical', config: { url } });
  assert.equal(r.status, 201, r.text);
  const id = r.json.id;
  const mine = await api(U.a, 'GET', `/api/data-sources/${id}`);
  assert.equal(mine.json.config.url, url, 'the owner can still edit it');
  for (const p of [`/api/data-sources/${id}`, '/api/data-sources']) {
    const v = await api(U.viewerA, 'GET', p);
    assert.equal(v.status, 200);
    assert.ok(!v.text.includes(PRIVATE_KEY), p);
  }
  assert.equal((await api(U.viewerA, 'GET', `/api/data-sources/${id}`)).json.config.url, 'https://calendar.example.com/***');
  r = await api(U.viewerA, 'POST', '/api/data-sources', { name: 'X', type: 'ical', config: { url } });
  assert.equal(r.status, 403);
  r = await api(U.viewerA, 'POST', '/api/widgets', { widget_type: 'calendar', name: 'X', config: {} });
  assert.equal(r.status, 403);
});
