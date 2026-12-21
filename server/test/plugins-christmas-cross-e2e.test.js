'use strict';

/*
 * TimeTinker and HolidayTinker together, against REAL boots of server.js (Christmas 2026 review).
 *
 * Four configurations: neither plugin, TimeTinker only, HolidayTinker only, both. In each, core
 * playlists keep working and a disabled plugin leaves nothing behind.
 *
 * With both enabled, a fictional household (two adults, three children, invited guests; all
 * synthetic) goes through the whole lifecycle:
 *   1-6   a TimeTinker Christmas capsule: private family messages, anonymous and attributed
 *         entries with and without reuse consent, event-only entries, predictions; moderation;
 *         sealed (nothing readable); revealed on schedule.
 *   7-9   the public archive (no private, event-only or unconsented-reuse entries) is imported into
 *         HolidayTinker and reaches its screen feed as memories.
 *   10-11 an approved entry is hidden in TimeTinker; a fresh archive and RECONCILE remove its copy;
 *         an older archive cannot bring it back.
 *   12    restart: both plugins keep their data; no second reveal.
 *   13-15 backup (TimeTinker DR tool, HolidayTinker export) and restore into a FRESH server with the
 *         core database: records, consent and provenance survive; privacy rules still hold.
 *   16    deleting the workspace removes both plugins' data.
 * And the two plugins do not interfere: separate storage, codes and kiosk doors; TimeTinker's
 * scheduler and HolidayTinker's feed keep their own time.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Database } = require('../db/sqlite-driver');
const { freePort } = require('./helpers/free-port');

const ROOT = path.join(__dirname, '..');
const PLUGINS = path.join(ROOT, '..', 'plugins');
const TT = '/api/plugins/timetinker';
const TTK = '/api/plugin-kiosk/timetinker';
const HT = '/api/plugins/holidaytinker';
const HTK = '/api/plugin-kiosk/holidaytinker';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const procs = [];
const dirs = [];
after(() => {
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* */ } }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
});

function newDir(tag) { const d = fs.mkdtempSync(path.join(os.tmpdir(), `st-xmas-${tag}-`)); dirs.push(d); return d; }
function pluginEnv(dataDir, on) {
  return on ? { PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: PLUGINS, PLUGINS_DIR: path.join(dataDir, 'plugins'), TIMETINKER_TICK_MS: '300', HOLIDAYTINKER_SWEEP_MS: '600000' } : {};
}
async function bootServer(dataDir, extraEnv) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(path.join(dataDir, 'boot.log'), 'a');
  const env = { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'e2e-christmas-family-test-secret-0123456789abcdef', ...extraEnv };
  for (const k of ['VIEW_TRUSTED_PROXIES', 'LAN_FENCE', 'LAN_FENCE_SCOPES', 'PLUGIN_DATA_DIR']) if (!(k in extraEnv)) delete env[k];
  if (!extraEnv.PLUGINS_ENABLED) delete env.PLUGINS_ENABLED;
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd] });
  procs.push(proc);
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(base + '/api/status')).ok) return { proc, base }; } catch { /* booting */ }
    await sleep(250);
  }
  throw new Error('server did not boot: ' + fs.readFileSync(path.join(dataDir, 'boot.log'), 'utf8').slice(-2000));
}
async function stop(proc) {
  await new Promise((r) => { if (proc.exitCode !== null) return r(); proc.once('exit', r); proc.kill('SIGTERM'); setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* */ } }, 6000); });
}
function enable(dataDir, ids) {
  const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
  try {
    for (const id of ['timetinker', 'holidaytinker']) {
      db.prepare("INSERT INTO plugin_state (id, enabled, settings, updated_at) VALUES (?, ?, ?, strftime('%s','now')) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, settings = excluded.settings")
        .run(id, ids.includes(id) ? 1 : 0, JSON.stringify({ kiosk_networks: 'loopback' }));
    }
  } finally { db.close(); }
}
function client(base) {
  const U = {};
  async function call(who, method, p, body, headers = {}) {
    const h = {};
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (who) { h.Authorization = `Bearer ${U[who].token}`; h['X-Workspace-Id'] = U[who].ws; }
    Object.assign(h, headers);
    const r = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const txt = await r.text();
    let json; try { json = JSON.parse(txt); } catch { json = txt; }
    return { status: r.status, body: json, raw: txt };
  }
  async function register(name) {
    const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${name.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}@family.test`, password: 'Passw0rd123!x', name }) });
    const b = await r.json();
    assert.equal(r.status, 201, JSON.stringify(b));
    U[name] = { token: b.token, id: b.user.id, ws: b.current_workspace_id, email: b.user.email };
    return U[name];
  }
  async function login(name, email) {
    const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Passw0rd123!x' }) });
    const b = await r.json();
    assert.equal(r.status, 200, JSON.stringify(b));
    U[name] = { token: b.token, id: b.user.id, ws: b.current_workspace_id, email };
  }
  return { U, call, register, login };
}
/* Core keeps working: a playlist can be created, listed and deleted. */
async function corePlaylistsWork(c, who) {
  const p = await c.call(who, 'POST', '/api/playlists', { name: 'Advent loop ' + crypto.randomBytes(2).toString('hex') });
  assert.ok([200, 201].includes(p.status), `create playlist: ${p.status} ${p.raw.slice(0, 200)}`);
  const list = await c.call(who, 'GET', '/api/playlists');
  assert.equal(list.status, 200);
  assert.ok(JSON.stringify(list.body).includes(p.body.id));
  assert.ok([200, 204].includes((await c.call(who, 'DELETE', '/api/playlists/' + p.body.id)).status));
}

describe('four configurations', () => {
  for (const cfg of [{ name: 'neither', on: [] }, { name: 'TimeTinker only', on: ['timetinker'] }, { name: 'HolidayTinker only', on: ['holidaytinker'] }]) {
    test(`${cfg.name}: the enabled plugin answers, the other does not exist, core playlists work`, async () => {
      const dir = newDir(cfg.name.split(' ')[0].toLowerCase());
      let s = await bootServer(dir, pluginEnv(dir, cfg.on.length > 0));
      await stop(s.proc);
      enable(dir, cfg.on);
      s = await bootServer(dir, pluginEnv(dir, cfg.on.length > 0));
      const c = client(s.base);
      await c.register('Parent');
      for (const [id, api] of [['timetinker', TT + '/overview'], ['holidaytinker', HT + '/state']]) {
        assert.equal((await c.call('Parent', 'GET', api)).status, cfg.on.includes(id) ? 200 : 404, `${id} ${api}`);
      }
      await corePlaylistsWork(c, 'Parent');
      await stop(s.proc);
      for (const id of ['timetinker', 'holidaytinker']) {
        assert.equal(fs.existsSync(path.join(dir, 'plugin-data', id)), cfg.on.includes(id), `${id} storage exists only when enabled`);
      }
    });
  }
});

describe('both plugins: a family Christmas, end to end', () => {
  let dir, srv, c, camp, codes, exp, archive1, ids;
  const pk = () => crypto.randomBytes(24).toString('base64url');
  const hdr = (code, p) => ({ 'X-TimeTinker-Key': code, 'X-TimeTinker-Participant': p || pk() });
  const sub = async (q, text, vis, more = {}) => {
    const r = await c.call(null, 'POST', TTK + '/submissions', { question_id: q, text, visibility: vis, consent_public: vis !== 'private', request_id: crypto.randomBytes(9).toString('base64url'), ...more }, hdr(codes.submit_code));
    assert.equal(r.status, 201, `${text}: ${r.raw.slice(0, 200)}`);
    return r.body.receipt;
  };
  const exportPublic = async (who = 'Mum') => { const r = await c.call(who, 'GET', TT + '/export?scope=public'); assert.equal(r.status, 200); return r.body; };
  const htFeed = async () => { const r = await c.call(null, 'GET', HTK + '/display', undefined, { 'X-HolidayTinker-Key': exp.display_code }); assert.equal(r.status, 200); return r.body; };
  const htImport = async (doc, extra = {}) => { const r = await c.call('Mum', 'POST', `${HT}/experiences/${exp.id}/memories/import-timetinker`, { archive: JSON.stringify(doc), ...extra }); assert.equal(r.status, 200, r.raw.slice(0, 300)); return r.body; };
  const receipts = {};

  before(async () => {
    dir = newDir('both');
    let s = await bootServer(dir, pluginEnv(dir, true));
    await stop(s.proc);
    enable(dir, ['timetinker', 'holidaytinker']);
    srv = await bootServer(dir, pluginEnv(dir, true));
    c = client(srv.base);
    await c.register('Mum');            // platform and workspace admin
    await c.register('Dad');
    const db = new Database(path.join(dir, 'db', 'remote_display.db'));
    db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(c.U.Mum.ws, c.U.Dad.id);
    db.close();
    c.U.DadInHome = { token: c.U.Dad.token, ws: c.U.Mum.ws };
  });
  after(async () => { if (srv) await stop(srv.proc); });

  test('1-6: capsule collects, is moderated, stays sealed, reveals on schedule exactly once', async () => {
    const now = Date.now();
    const r = await c.call('Mum', 'POST', TT + '/campaigns', { template: 'christmas', name: 'Christmas 2026 capsule (synthetic)', base_url: srv.base,
      opens_at: new Date(now - 60000).toISOString(), closes_at: new Date(now + 14000).toISOString(), reveal_at: new Date(now + 20000).toISOString(), settings: { per_participant: 20 } });
    assert.equal(r.status, 201, r.raw);
    camp = r.body;
    assert.equal((await c.call('Mum', 'POST', `${TT}/campaigns/${camp.id}/transition`, { to: 'collecting' })).status, 200);
    codes = (await c.call('DadInHome', 'GET', `${TT}/campaigns/${camp.id}/codes`)).body;
    const qs = (await c.call(null, 'GET', TTK + '/campaign', undefined, hdr(codes.submit_code))).body.questions;
    const q = qs[0].id;
    const pred = (qs.find((x) => x.kind === 'prediction') || qs[0]).id;
    receipts.private = await sub(q, 'PRIVATE note from Mum to the kids: we are so proud', 'private', { display_name: 'Mum' });
    receipts.anonReuse = await sub(q, 'ANON-REUSE: best Christmas ever, the snow!', 'public_anonymous', { consent_reuse: true, display_name: 'Kid One' });
    receipts.attrReuse = await sub(q, 'ATTR-REUSE: thankful for Grandpa\'s stories', 'public_attributed', { consent_reuse: true, display_name: 'Kid Two' });
    receipts.anonNoReuse = await sub(q, 'ANON-NOREUSE: just for tonight', 'public_anonymous', { display_name: 'Kid Three' });
    receipts.event = await sub(q, 'EVENT-ONLY: hello from the guest table', 'event_display', { display_name: 'Guest A' });
    receipts.toHide = await sub(q, 'TO-HIDE: the cat ate the tinsel', 'public_anonymous', { consent_reuse: true });
    receipts.pred = await sub(pred, 'PREDICTION: next year we go skiing', 'public_attributed', { consent_reuse: true, display_name: 'Dad' });
    const ev = await c.call(null, 'POST', TTK + '/submissions', { question_id: q, text: 'event with reuse?', visibility: 'event_display', consent_public: true, consent_reuse: true }, hdr(codes.submit_code));
    assert.equal(ev.status, 400, 'reuse consent is refused for an event-only entry');
    const list = (await c.call('DadInHome', 'GET', `${TT}/campaigns/${camp.id}/submissions?visibility=public&limit=50`)).body.items;
    ids = Object.fromEntries(list.map((x) => [x.text.split(':')[0], x.id]));
    assert.equal((await c.call('DadInHome', 'POST', TT + '/moderation', { ids: list.map((x) => x.id), action: 'approve' })).status, 200);
    // Sealed: nothing readable on screens or receipts before the reveal.
    const early = await c.call(null, 'GET', `${TTK}/display?kind=reveal&k=${encodeURIComponent(codes.display_code)}`);
    assert.equal(early.status, 200);
    assert.equal(early.body.entries.length, 0);
    assert.ok(!early.raw.includes('PRIVATE') && !early.raw.includes('ANON-REUSE'));
    const rl = await c.call(null, 'POST', TTK + '/receipt', { code: receipts.anonReuse }, hdr(codes.submit_code));
    assert.equal(rl.body.text, null, 'a receipt shows no text before the reveal');
    // The reveal, on TimeTinker's own scheduler.
    let shown = [];
    for (let i = 0; i < 120 && !shown.length; i++) {
      await sleep(300);
      const d = await c.call(null, 'GET', `${TTK}/display?kind=reveal&limit=50&k=${encodeURIComponent(codes.display_code)}`);
      shown = d.body.entries || [];
    }
    const texts = shown.map((e) => e.text.split(':')[0]).sort();
    assert.deepEqual(texts, ['ANON-NOREUSE', 'ANON-REUSE', 'ATTR-REUSE', 'EVENT-ONLY', 'PREDICTION', 'TO-HIDE'], 'screens show every public and event-only entry, never the private one');
    assert.equal(shown.find((e) => e.text.startsWith('ANON-REUSE')).by, '', 'anonymous stays anonymous');
    assert.equal(shown.find((e) => e.text.startsWith('ATTR-REUSE')).by, 'Kid Two');
  });

  test('7-9: the public archive carries only reusable entries; HolidayTinker imports them as memories', async () => {
    archive1 = await exportPublic();
    const raw = JSON.stringify(archive1);
    for (const m of ['PRIVATE', 'EVENT-ONLY', 'ANON-NOREUSE', 'Kid One', 'Kid Three', 'Guest A']) assert.ok(!raw.includes(m), `${m} is not in the public archive`);
    assert.equal(archive1.consent_model, 'explicit-reuse-v1');
    const setup = await c.call('Mum', 'POST', HT + '/setup', { name: 'Our Christmas (synthetic)', household: 'The Example Family', base_url: srv.base });
    assert.equal(setup.status, 201, setup.raw);
    exp = setup.body.state.experiences[0];
    const out = await htImport(archive1);
    assert.equal(out.added, 4, JSON.stringify(out));
    const feed = await htFeed();
    const mem = feed.memories.map((m) => m.text.split(':')[0]).sort();
    assert.deepEqual(mem, ['ANON-REUSE', 'ATTR-REUSE', 'PREDICTION', 'TO-HIDE']);
    assert.equal(feed.memories.find((m) => m.text.startsWith('ATTR-REUSE')).nick, 'Kid Two');
    assert.equal(feed.memories.find((m) => m.text.startsWith('ANON-REUSE')).nick, '');
    assert.equal(feed.mem_page.total, 4);
    // A forged archive claiming reuse for an event-only entry is refused by HolidayTinker itself.
    const forged = structuredClone(archive1);
    forged.campaigns[0].entries.push({ id: 'forged-entry-0001', original_text: 'FORGED event only', visibility: 'event_display', consent_public: true, consent_reuse: true, created_at: new Date().toISOString() });
    const f = await htImport(forged);
    assert.equal(f.refused.event_only, 1);
    assert.ok(!JSON.stringify((await htFeed()).memories).includes('FORGED'));
  });

  test('10-11: hide in TimeTinker, reconcile in HolidayTinker; an older archive cannot bring it back', async () => {
    assert.equal((await c.call('DadInHome', 'POST', TT + '/moderation', { ids: [ids['TO-HIDE']], action: 'hide' })).status, 200);
    await sleep(50);
    const fresh = await exportPublic();
    assert.ok(fresh.campaigns[0].withdrawn.includes(ids['TO-HIDE']));
    const imp = await htImport(fresh);
    assert.equal(imp.reconcile, 1);
    const prev = await c.call('Mum', 'POST', `${HT}/experiences/${exp.id}/memories/reconcile-timetinker`, { archive: JSON.stringify(fresh) });
    assert.equal(prev.body.applied, false);
    assert.equal(prev.body.remove.length, 1);
    assert.ok((await htFeed()).memories.some((m) => m.text.startsWith('TO-HIDE')), 'a preview changes nothing');
    const app = await c.call('Mum', 'POST', `${HT}/experiences/${exp.id}/memories/reconcile-timetinker`, { archive: JSON.stringify(fresh), apply: true });
    assert.equal(app.status, 200);
    assert.ok(!(await htFeed()).memories.some((m) => m.text.startsWith('TO-HIDE')));
    const stale = await htImport(archive1);
    assert.equal(stale.withdrawn_earlier, 1);
    assert.ok(!(await htFeed()).memories.some((m) => m.text.startsWith('TO-HIDE')));
  });

  test('12: a restart keeps both plugins\' data and never reveals twice', async () => {
    await stop(srv.proc);
    srv = await bootServer(dir, pluginEnv(dir, true));
    const c2 = client(srv.base);
    c2.U.Mum = c.U.Mum;
    c.U.Mum = c2.U.Mum;
    Object.assign(c, { call: c2.call });
    await sleep(1200);   // several TimeTinker scheduler ticks
    const db = new Database(path.join(dir, 'plugin-data', 'timetinker', 'timetinker.db'), { readonly: true });
    try {
      const n = db.prepare("SELECT COUNT(*) AS n FROM reveal_events WHERE target_id = ? AND action = 'reveal'").get(camp.id).n;
      assert.equal(n, 1, 'exactly one reveal event');
    } finally { db.close(); }
    assert.equal((await htFeed()).memories.length, 3);
    assert.equal((await c.call(null, 'GET', `${TTK}/display?kind=reveal&limit=50&k=${encodeURIComponent(codes.display_code)}`)).body.entries.length, 5);
  });

  test('13-15: back up both, restore into a fresh server: records, consent and provenance survive', async () => {
    const htBackup = (await c.call('Mum', 'GET', HT + '/export')).body;
    assert.equal(htBackup.format, 'holidaytinker-backup');
    const ttBackupDir = path.join(newDir('ttbak'), 'b');
    execFileSync(process.execPath, [path.join(PLUGINS, 'timetinker', 'tools', 'backup.js'), '--data-dir', dir, '--out', ttBackupDir], { cwd: ROOT });
    await stop(srv.proc);
    // The fresh server gets the core database (ScreenTinker's own backup), then each plugin's.
    const dir2 = newDir('restored');
    fs.mkdirSync(path.join(dir2, 'db'), { recursive: true });
    const src = new Database(path.join(dir, 'db', 'remote_display.db'));
    try { src.exec(`VACUUM INTO '${path.join(dir2, 'db', 'remote_display.db').replace(/'/g, "''")}'`); } finally { src.close(); }
    execFileSync(process.execPath, [path.join(PLUGINS, 'timetinker', 'tools', 'restore.js'), '--from', ttBackupDir, '--data-dir', dir2], { cwd: ROOT });
    srv = await bootServer(dir2, pluginEnv(dir2, true));
    const c3 = client(srv.base);
    await c3.login('Mum', c.U.Mum.email);
    Object.assign(c, { call: c3.call }); c.U.Mum = c3.U.Mum;
    const r = await c.call('Mum', 'POST', HT + '/import', { backup: htBackup, replace: true });
    assert.equal(r.status, 200, r.raw.slice(0, 300));
    exp = r.body.state.experiences[0];
    const feed = await htFeed();
    assert.deepEqual(feed.memories.map((m) => m.text.split(':')[0]).sort(), ['ANON-REUSE', 'ATTR-REUSE', 'PREDICTION']);
    const st = (await c.call('Mum', 'GET', HT + '/state')).body.experiences[0];
    assert.ok(st.memories.every((m) => m.src && /^tt:/.test(m.src.key)), 'provenance restored');
    assert.equal(st.mem_tombstones.withdrawn, 1, 'the withdrawal survives the restore');
    const again = await htImport(archive1);
    assert.equal(again.withdrawn_earlier, 1, 'and still blocks the stale archive');
    const pub = await exportPublic();
    const raw = JSON.stringify(pub);
    for (const m of ['PRIVATE', 'EVENT-ONLY', 'ANON-NOREUSE', 'TO-HIDE']) assert.ok(!raw.includes(m), `${m} still not in a public archive after restore`);
    const codes2 = (await c.call('Mum', 'GET', `${TT}/campaigns/${camp.id}/codes`)).body;
    const d = await c.call(null, 'GET', `${TTK}/display?kind=reveal&limit=50&k=${encodeURIComponent(codes2.display_code)}`);
    assert.equal(d.status, 200);
    assert.ok(!d.raw.includes('PRIVATE'), 'private stays off screens after restore');
    assert.ok(d.raw.includes('EVENT-ONLY'), 'event-only still shows at the event after restore');
    dir = dir2;
  });

  test('the plugins do not interfere: separate storage, codes and doors; core playlists still work', async () => {
    assert.ok(fs.existsSync(path.join(dir, 'plugin-data', 'timetinker', 'timetinker.db')));
    // HolidayTinker writes behind (memory first, then an atomic file write a moment later): wait for it.
    const htDir = path.join(dir, 'plugin-data', 'holidaytinker');
    for (let i = 0; i < 50 && !fs.readdirSync(htDir).some((f) => /^ws-/.test(f)); i++) await sleep(100);
    assert.ok(fs.readdirSync(htDir).some((f) => /^ws-/.test(f)), `HolidayTinker files: ${JSON.stringify(fs.readdirSync(htDir))}`);
    assert.equal(fs.readdirSync(path.join(dir, 'plugin-data', 'holidaytinker')).some((f) => /timetinker/.test(f)), false);
    // A HolidayTinker code is nothing to TimeTinker's door, and the other way round.
    assert.notEqual((await c.call(null, 'GET', `${TTK}/display?kind=reveal&k=${encodeURIComponent(exp.display_code)}`)).status, 200);
    const tcode = (await c.call('Mum', 'GET', `${TT}/campaigns/${camp.id}/codes`)).body.display_code;
    assert.notEqual((await c.call(null, 'GET', HTK + '/display', undefined, { 'X-HolidayTinker-Key': tcode })).status, 200);
    await corePlaylistsWork(c, 'Mum');
  });

  test('16: deleting the workspace removes both plugins\' data', async () => {
    const st = (await c.call('Mum', 'GET', TT + '/overview')).body;
    assert.ok(st);
    const ws = c.U.Mum.ws;
    // The platform admin deletes the family workspace (the core admin route fires workspace.deleted).
    const del = await c.call('Mum', 'DELETE', `/api/admin/workspaces/${ws}`);
    assert.ok([200, 204].includes(del.status), `delete workspace: ${del.status} ${del.raw.slice(0, 200)}`);
    await sleep(800);
    const db = new Database(path.join(dir, 'plugin-data', 'timetinker', 'timetinker.db'), { readonly: true });
    try { assert.equal(db.prepare('SELECT COUNT(*) AS n FROM campaigns WHERE workspace_id = ?').get(ws).n, 0, 'TimeTinker rows gone'); } finally { db.close(); }
    const htFiles = fs.readdirSync(path.join(dir, 'plugin-data', 'holidaytinker')).filter((f) => /^ws-.*\.json$/.test(f));
    assert.equal(htFiles.length, 0, 'HolidayTinker workspace file gone');
  });
});
