'use strict';

/*
 * TimeTinker (plugins/timetinker) against REAL boots of server.js:
 *   - plugins OFF: none of it exists, no storage is created (P1);
 *   - enabled: dashboard API roles and workspace isolation, the fenced kiosk door (submit codes vs
 *     display codes, the LAN fence), moderation, a scheduled reveal by the background scheduler,
 *     core-rendered widgets that carry no entry text, export / import, and a reveal that falls due
 *     while the server is DOWN happening once on the next boot;
 *   - disabled again: its routes are gone and its widgets render core's quiet blank.
 *
 * The test client connects from 127.0.0.1. The plugin's default networks are `private`, which does
 * not include loopback, so "outside the fence" is the default and the setting names `loopback`.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Database } = require('../db/sqlite-driver');
const { freePort } = require('./helpers/free-port');

const ROOT = path.join(__dirname, '..');
const PLUGINS = path.join(ROOT, '..', 'plugins');
const TT = '/api/plugins/timetinker';
const KIOSK = '/api/plugin-kiosk/timetinker';

const procs = [];
const dirs = [];
after(() => {
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* */ } }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
});

async function bootServer(dataDir, extraEnv) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(path.join(dataDir, 'boot.log'), 'a');
  const env = { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'e2e-timetinker', TIMETINKER_TICK_MS: '300', ...extraEnv };
  for (const k of ['VIEW_TRUSTED_PROXIES', 'LAN_FENCE', 'LAN_FENCE_SCOPES', 'PLUGIN_DATA_DIR']) if (!(k in extraEnv)) delete env[k];
  if (!extraEnv.PLUGINS_ENABLED) delete env.PLUGINS_ENABLED;
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd] });
  procs.push(proc);
  for (let i = 0; i < 160; i++) {
    try { if ((await fetch(base + '/api/status')).ok) return { proc, base }; } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not boot: ' + fs.readFileSync(path.join(dataDir, 'boot.log'), 'utf8').slice(-2000));
}
async function stop(proc) {
  await new Promise((r) => { proc.once('exit', r); proc.kill('SIGTERM'); setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* */ } }, 5000); });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(150); }
}

function client(base, U = {}) {
  async function call(who, method, p, body, headers = {}) {
    const h = {};
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (who) { h.Authorization = `Bearer ${U[who].token}`; h['X-Workspace-Id'] = U[who].ws; }
    Object.assign(h, headers);
    const r = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json, headers: r.headers };
  }
  async function register(name) {
    const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${name}-${crypto.randomBytes(4).toString('hex')}@tt.test`, password: 'Passw0rd123!x', name }) });
    const b = await r.json();
    assert.equal(r.status, 201, JSON.stringify(b));
    U[name] = { token: b.token, id: b.user.id, ws: b.current_workspace_id, email: b.user.email };
    return U[name];
  }
  return { U, call, register };
}
const pk = () => crypto.randomBytes(24).toString('base64url');
const kioskHdr = (code, participant) => ({ 'X-TimeTinker-Key': code, 'X-TimeTinker-Participant': participant || pk() });
const iso = (ms) => new Date(ms).toISOString();

test('plugins off: no TimeTinker API, no kiosk door, no storage (P1)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-off-'));
  dirs.push(dataDir);
  const { proc, base } = await bootServer(dataDir, {});
  const c = client(base);
  await c.register('off');
  assert.equal((await c.call('off', 'GET', TT + '/overview')).status, 404);
  assert.equal((await c.call(null, 'GET', KIOSK + '/campaign', undefined, kioskHdr('tts_' + 'a'.repeat(32) + '_' + 'b'.repeat(32)))).status, 404);
  const page = await fetch(base + '/plugins/timetinker/submit.html');
  assert.notEqual(page.status, 200);
  await stop(proc);
  assert.equal(fs.existsSync(path.join(dataDir, 'plugin-data', 'timetinker')), false, 'no storage created');
});

describe('TimeTinker enabled', () => {
  let dataDir; let srv; let c; let env;
  const dbPath = () => path.join(dataDir, 'db', 'remote_display.db');
  const setSetting = (obj) => {
    const db = new Database(dbPath());
    try { db.prepare("UPDATE plugin_state SET settings = ? WHERE id = 'timetinker'").run(JSON.stringify(obj)); } finally { db.close(); }
  };
  let campaign; let codes;

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-on-'));
    dirs.push(dataDir);
    env = { PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: PLUGINS, PLUGINS_DIR: path.join(dataDir, 'plugins') };
    let s = await bootServer(dataDir, env);
    await stop(s.proc);
    const db = new Database(dbPath());
    db.prepare("INSERT INTO plugin_state (id, enabled, updated_at) VALUES ('timetinker', 1, strftime('%s','now')) ON CONFLICT(id) DO UPDATE SET enabled = 1").run();
    db.close();
    s = await bootServer(dataDir, env);
    srv = s;
    c = client(s.base);
    await c.register('alice');
    await c.register('bob');
    await c.register('vera');
    const db2 = new Database(dbPath());
    db2.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(c.U.alice.ws, c.U.vera.id);
    db2.close();
    c.U.veraInA = { token: c.U.vera.token, ws: c.U.alice.ws };
  });
  after(async () => { if (srv) await stop(srv.proc); });

  test('loaded: one dashboard page, six widget types, its own database file', async () => {
    const pages = await c.call('alice', 'GET', '/api/plugin-pages');
    assert.equal(pages.status, 200);
    assert.ok(JSON.stringify(pages.body).includes('timetinker'), JSON.stringify(pages.body));
    const types = await c.call('alice', 'GET', '/api/widgets/plugin-types');
    const tt = types.body.types.filter((t) => t.plugin_id === 'timetinker').map((t) => t.type).sort();
    assert.deepEqual(tt, ['timetinker-countdown', 'timetinker-leaderboard', 'timetinker-memories', 'timetinker-participate', 'timetinker-reveal', 'timetinker-then-now']);
    assert.ok(fs.existsSync(path.join(dataDir, 'plugin-data', 'timetinker', 'timetinker.db')));
    const st = fs.statSync(path.join(dataDir, 'plugin-data', 'timetinker', 'secret.key'));
    assert.equal(st.mode & 0o077, 0, 'the secret is private to the server user');
    const main = new Database(dbPath());
    try { assert.equal(main.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE '%campaign%' AND sql LIKE '%reveal_at%'").get().n, 0, 'nothing added to the main database'); } finally { main.close(); }
  });

  test('roles and isolation: viewer reads but cannot write; another workspace gets 404', async () => {
    const created = await c.call('alice', 'POST', TT + '/campaigns', { template: 'cyphercon', base_url: 'http://192.168.1.50:3001' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    campaign = created.body;
    assert.equal(campaign.status, 'draft');
    assert.equal(campaign.counts.questions, 6);
    assert.equal((await c.call('veraInA', 'GET', TT + '/campaigns/' + campaign.id)).status, 200);
    assert.equal((await c.call('veraInA', 'POST', TT + '/campaigns', { template: 'blank' })).status, 403);
    assert.equal((await c.call('veraInA', 'GET', TT + '/campaigns/' + campaign.id + '/submissions')).status, 403);
    assert.equal((await c.call('veraInA', 'GET', TT + '/export?scope=backup')).status, 403);
    for (const [m, p] of [['GET', ''], ['PATCH', ''], ['DELETE', ''], ['GET', '/codes'], ['GET', '/submissions'], ['GET', '/analytics'], ['POST', '/transition']]) {
      const r = await c.call('bob', m, TT + '/campaigns/' + campaign.id + p, m === 'GET' || m === 'DELETE' ? undefined : { to: 'collecting', name: 'x' });
      assert.equal(r.status, 404, `${m} ${p} from another workspace answers 404, got ${r.status}`);
    }
    assert.equal((await c.call('bob', 'GET', TT + '/campaigns')).body.campaigns.length, 0);
    const open = await c.call('alice', 'POST', TT + '/campaigns/' + campaign.id + '/transition', { to: 'collecting' });
    assert.equal(open.status, 200, JSON.stringify(open.body));
    codes = (await c.call('alice', 'GET', TT + '/campaigns/' + campaign.id + '/codes')).body;
    assert.match(codes.submit_url, /^http:\/\/192\.168\.1\.50:3001\/plugins\/timetinker\/submit\.html#c=tts_/);
    assert.match(codes.qr_svg, /^<svg/);
  });

  test('kiosk door: fenced, purpose-bound codes, private by default, receipts', async () => {
    // Loopback is outside the default "private" networks: same 403 for a good and a bad code.
    const outside = await c.call(null, 'GET', KIOSK + '/campaign', undefined, kioskHdr(codes.submit_code));
    assert.equal(outside.status, 403);
    assert.equal(outside.body.code, 'network_not_allowed');
    const outsideBad = await c.call(null, 'GET', KIOSK + '/campaign', undefined, kioskHdr('tts_' + 'a'.repeat(32) + '_' + 'b'.repeat(32)));
    assert.equal(outsideBad.status, 403);
    setSetting({ kiosk_networks: 'loopback' });
    const camp = await c.call(null, 'GET', KIOSK + '/campaign', undefined, kioskHdr(codes.submit_code));
    assert.equal(camp.status, 200, JSON.stringify(camp.body));
    assert.equal(camp.body.accepting, true);
    assert.equal(camp.body.default_visibility, 'private');
    assert.ok(!('settings' in camp.body) && !('base_url' in camp.body), 'no operator settings leak to phones');
    assert.equal((await c.call(null, 'GET', KIOSK + '/campaign', undefined, kioskHdr(codes.display_code))).status, 404, 'a display code cannot read the submission view');
    assert.equal((await c.call(null, 'GET', KIOSK + '/display?k=' + codes.submit_code)).status, 404, 'a submission code is not a display code');
    assert.equal((await c.call(null, 'GET', KIOSK + '/campaign', undefined, kioskHdr('garbage'))).status, 401);
    const q = camp.body.questions;
    const p1 = pk();
    const a = await c.call(null, 'POST', KIOSK + '/submissions', { question_id: q[0].id, text: 'PUBLIC-ONE quantum ends RSA', visibility: 'public_attributed', consent_public: true, display_name: 'zer0cool' }, kioskHdr(codes.submit_code, p1));
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.match(a.body.receipt, /^TT-/);
    const noConsent = await c.call(null, 'POST', KIOSK + '/submissions', { question_id: q[1].id, text: 'x', visibility: 'public_anonymous' }, kioskHdr(codes.submit_code));
    assert.equal(noConsent.status, 400);
    assert.equal(noConsent.body.code, 'consent_required');
    const priv = await c.call(null, 'POST', KIOSK + '/submissions', { question_id: q[5].id, text: 'PRIVATE-SECRET-TEXT' }, kioskHdr(codes.submit_code));
    assert.equal(priv.status, 201);
    const b = await c.call(null, 'POST', KIOSK + '/submissions', { question_id: q[1].id, text: 'PUBLIC-TWO floppy disks', visibility: 'public_anonymous', consent_public: true }, kioskHdr(codes.submit_code));
    assert.equal(b.status, 201);
    const c3 = await c.call(null, 'POST', KIOSK + '/submissions', { question_id: q[2].id, text: 'REJECTED-THREE', visibility: 'public_anonymous', consent_public: true }, kioskHdr(codes.submit_code));
    assert.equal(c3.status, 201);
    const huge = await c.call(null, 'POST', KIOSK + '/submissions', JSON.stringify({ question_id: q[0].id, text: 'x'.repeat(20000) }), { ...kioskHdr(codes.submit_code), 'Content-Type': 'application/json' });
    assert.equal(huge.status, 413, 'core caps the kiosk body at 16 KiB');
    const r = await c.call(null, 'POST', KIOSK + '/receipt', { code: a.body.receipt }, kioskHdr(codes.submit_code));
    assert.equal(r.status, 200);
    assert.equal(r.body.text, null, 'sealed: the receipt does not open the text early');
    const feed = await c.call(null, 'GET', KIOSK + '/display?kind=reveal&k=' + codes.display_code);
    assert.equal(feed.status, 200);
    assert.equal(feed.headers.get('access-control-allow-origin'), '*');
    assert.equal(feed.body.revealed, false);
    assert.deepEqual(feed.body.entries, []);
    assert.equal(feed.body.stats.entries, 4);
    assert.ok(!JSON.stringify(feed.body).match(/PUBLIC-ONE|PRIVATE-SECRET|REJECTED/), 'nothing sealed in the feed');
  });

  test('moderation, widgets, scheduled reveal by the background scheduler', async () => {
    const list = await c.call('alice', 'GET', TT + '/campaigns/' + campaign.id + '/submissions');
    assert.equal(list.status, 200);
    const priv = list.body.items.find((i) => i.visibility === 'private');
    assert.equal(priv.text, null, 'moderators never see private text');
    assert.ok(!JSON.stringify(list.body).includes('PRIVATE-SECRET-TEXT'));
    const byText = (t) => list.body.items.find((i) => i.text && i.text.startsWith(t)).id;
    assert.equal((await c.call('alice', 'POST', TT + '/moderation', { ids: [byText('PUBLIC-ONE'), byText('PUBLIC-TWO')], action: 'approve' })).body.changed, 2);
    assert.equal((await c.call('alice', 'POST', TT + '/moderation', { ids: [byText('REJECTED')], action: 'reject', reason: 'spam' })).body.changed, 1);
    assert.equal((await c.call('bob', 'POST', TT + '/moderation', { ids: [byText('REJECTED')], action: 'approve' })).status, 404);

    // A reveal 3 s from now, scheduled.
    const revealAt = Date.now() + 3000;
    const patch = await c.call('alice', 'PATCH', TT + '/campaigns/' + campaign.id, { closes_at: iso(Date.now() + 1500), reveal_at: iso(revealAt) });
    assert.equal(patch.status, 200, JSON.stringify(patch.body));
    // Widgets, through core's own render route.
    const widgetIds = {};
    for (const type of ['timetinker-countdown', 'timetinker-reveal', 'timetinker-participate', 'timetinker-then-now', 'timetinker-leaderboard', 'timetinker-memories']) {
      const w = await c.call('alice', 'POST', '/api/widgets', { name: type, widget_type: type, config: { display_code: codes.display_code } });
      assert.equal(w.status, 201, JSON.stringify(w.body));
      widgetIds[type] = w.body.id;
    }
    const wBob = await c.call('bob', 'POST', '/api/widgets', { name: 'steal', widget_type: 'timetinker-reveal', config: { display_code: codes.display_code } });
    assert.equal(wBob.status, 201);
    const stolen = await (await fetch(srv.base + '/api/widgets/' + wBob.body.id + '/render')).text();
    assert.match(stolen, /paste a display code/, 'another workspace cannot show this campaign');

    const sealedAt = await until(async () => (await c.call('alice', 'GET', TT + '/campaigns/' + campaign.id)).body.status === 'scheduled');
    assert.ok(sealedAt, 'the scheduler sealed at the deadline');
    const late = await c.call(null, 'POST', KIOSK + '/submissions', { question_id: (await c.call(null, 'GET', KIOSK + '/campaign', undefined, kioskHdr(codes.submit_code))).body.questions[0].id, text: 'too late' }, kioskHdr(codes.submit_code));
    assert.equal(late.status, 409);
    const early = await c.call('alice', 'POST', TT + '/campaigns/' + campaign.id + '/transition', { to: 'revealed' });
    assert.equal(early.status, 409, 'no early reveal by hand');

    const revealed = await until(async () => (await c.call('alice', 'GET', TT + '/campaigns/' + campaign.id)).body.status === 'revealed', 10000);
    assert.ok(revealed, 'the scheduler revealed on time');
    assert.ok(Date.now() >= revealAt);
    const feed = await c.call(null, 'GET', KIOSK + '/display?kind=reveal&k=' + codes.display_code);
    const texts = feed.body.entries.map((e) => e.text).sort();
    assert.deepEqual(texts, ['PUBLIC-ONE quantum ends RSA', 'PUBLIC-TWO floppy disks']);
    assert.equal(feed.body.entries.find((e) => e.text.startsWith('PUBLIC-ONE')).by, 'zer0cool');
    assert.ok(!JSON.stringify(feed.body).match(/PRIVATE-SECRET|REJECTED/));
    for (const [type, id] of Object.entries(widgetIds)) {
      const res = await fetch(srv.base + '/api/widgets/' + id + '/render?rev=1');
      const html = await res.text();
      assert.equal(res.status, 200);
      assert.match(html, /meta name="st-widget" content="timetinker"/, type);
      assert.ok(!html.includes('PUBLIC-ONE') && !html.includes('PRIVATE-SECRET'), `${type}: a cached page carries no entries`);
    }
    // Revoking approval removes the entry from the very next feed.
    await c.call('alice', 'POST', TT + '/moderation', { ids: [byText('PUBLIC-TWO')], action: 'hide', reason: 'asked' });
    const after = await c.call(null, 'GET', KIOSK + '/display?kind=reveal&k=' + codes.display_code);
    assert.deepEqual(after.body.entries.map((e) => e.text), ['PUBLIC-ONE quantum ends RSA']);
    // Outcome and audit
    const preds = await c.call('alice', 'GET', TT + '/campaigns/' + campaign.id + '/predictions');
    const p = preds.body.predictions.find((x) => x.prediction && x.prediction.startsWith('PUBLIC-ONE'));
    assert.equal((await c.call('alice', 'POST', TT + '/predictions/' + p.id + '/outcome', { actual_text: 'RSA survived', verdict: 'incorrect' })).status, 200);
    const tn = await c.call(null, 'GET', KIOSK + '/display?kind=then_now&k=' + codes.display_code);
    assert.equal(tn.body.then_now[0].outcome, 'RSA survived');
    const audit = await c.call('alice', 'GET', TT + '/audit');
    assert.ok(audit.body.audit.some((x) => x.action === 'campaign.revealed' && x.actor === 'scheduler'));
    assert.ok(!JSON.stringify(audit.body).match(/PUBLIC-ONE|PRIVATE-SECRET/), 'the audit log has no message text');
  });

  test('export and import through the API; malformed archives are refused', async () => {
    const exp = await fetch(srv.base + TT + '/export?scope=backup', { headers: { Authorization: `Bearer ${c.U.alice.token}`, 'X-Workspace-Id': c.U.alice.ws } });
    assert.equal(exp.status, 200);
    assert.match(exp.headers.get('content-disposition'), /attachment; filename="timetinker-backup-/);
    const doc = await exp.json();
    assert.equal(doc.format, 'timetinker-archive');
    const pub = await fetch(srv.base + TT + '/export?scope=public', { headers: { Authorization: `Bearer ${c.U.alice.token}`, 'X-Workspace-Id': c.U.alice.ws } });
    assert.ok(!(await pub.text()).match(/PRIVATE-SECRET|REJECTED|PUBLIC-TWO/), 'the public archive holds only displayable entries');
    const bad = await c.call('bob', 'POST', TT + '/import', { format: 'timetinker-archive', version: 2, scope: 'backup', campaigns: [] });
    assert.equal(bad.status, 400);
    const imp = await c.call('bob', 'POST', TT + '/import', doc);
    assert.equal(imp.status, 201, JSON.stringify(imp.body));
    assert.equal(imp.body.campaigns, 1);
    const bobs = await c.call('bob', 'GET', TT + '/campaigns');
    assert.notEqual(bobs.body.campaigns[0].id, campaign.id);
  });

  test('a reveal that falls due while the server is down happens once, on the next boot', async () => {
    const c2 = await c.call('alice', 'POST', TT + '/campaigns', { template: 'christmas', reveal_at: iso(Date.now() + 2500), base_url: 'http://192.168.1.50:3001' });
    assert.equal(c2.status, 201, JSON.stringify(c2.body));
    assert.equal((await c.call('alice', 'POST', TT + '/campaigns/' + c2.body.id + '/transition', { to: 'scheduled' })).status, 200);
    await stop(srv.proc);
    await sleep(3500);
    srv = await bootServer(dataDir, env);
    c = client(srv.base, c.U);
    const ok = await until(async () => (await c.call('alice', 'GET', TT + '/campaigns/' + c2.body.id)).body.status === 'revealed', 10000);
    assert.ok(ok, 'revealed after restart');
    const r = await c.call('alice', 'GET', TT + '/reveals');
    const ev = r.body.past.filter((e) => e.target_id === c2.body.id && e.action === 'reveal');
    assert.equal(ev.length, 1, 'exactly one reveal event');
    assert.ok(ev[0].late_ms > 0, 'lateness recorded');
    // Data survived the restart
    assert.equal((await c.call('alice', 'GET', TT + '/campaigns/' + campaign.id)).body.status, 'revealed');
  });

  test('capsules are private to their owner, even from workspace admins', async () => {
    const cap = await c.call('veraInA', 'POST', TT + '/capsules', { title: 'Vera to Vera', type: 'personal', reveal_at: iso(Date.now() + 86400000) });
    assert.equal(cap.status, 201);
    await c.call('veraInA', 'POST', TT + '/capsules/' + cap.body.id + '/entries', { text: 'VERA-PRIVATE' });
    assert.equal((await c.call('alice', 'GET', TT + '/capsules/' + cap.body.id)).status, 404, 'the workspace owner cannot open it');
    const exp = await fetch(srv.base + TT + '/export?scope=backup', { headers: { Authorization: `Bearer ${c.U.alice.token}`, 'X-Workspace-Id': c.U.alice.ws } });
    assert.ok(!(await exp.text()).includes('VERA-PRIVATE'), 'not in the workspace backup either');
  });

  test('disabled again: routes gone, widgets render the quiet blank', async () => {
    const w = await c.call('alice', 'POST', '/api/widgets', { name: 'cd', widget_type: 'timetinker-countdown', config: { display_code: codes.display_code } });
    assert.equal(w.status, 201);
    await stop(srv.proc);
    const db = new Database(dbPath());
    db.prepare("UPDATE plugin_state SET enabled = 0 WHERE id = 'timetinker'").run();
    db.close();
    srv = await bootServer(dataDir, env);
    c = client(srv.base, c.U);
    assert.equal((await c.call('alice', 'GET', TT + '/overview')).status, 404);
    assert.equal((await c.call(null, 'GET', KIOSK + '/display?k=' + codes.display_code)).status, 404);
    const html = await (await fetch(srv.base + '/api/widgets/' + w.body.id + '/render')).text();
    assert.match(html, /<meta name="st-widget" content="unknown">/);
    assert.ok(fs.existsSync(path.join(dataDir, 'plugin-data', 'timetinker', 'timetinker.db')), 'data is kept while disabled');
  });
});
