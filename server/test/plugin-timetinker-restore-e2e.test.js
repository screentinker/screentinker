'use strict';

/*
 * TimeTinker review finding F5: a real disaster-recovery round trip, not just an export.
 *
 * Server A (its own DATA_DIR) gets campaigns, receipts, private and public entries, moderation
 * history, predictions, outcomes, votes, a coin batch with links, a personal capsule, a pending reveal
 * and audit history. Then: the core database is copied (what ScreenTinker's backup does) and
 * plugins/timetinker/tools/backup.js takes the plugin backup while A is RUNNING. Server B starts from
 * a clean DATA_DIR with those restored (tools/restore.js). We compare row counts, relationships,
 * timestamps, receipts, QR/display codes, owner-only capsule access and the pending reveal, which must
 * still happen on time. Variants: no secret.key (codes need replacing, receipts survive), and plugin
 * data restored next to the WRONG core database (the sweep must delete nothing).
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
const TOOLS = path.join(PLUGINS, 'timetinker', 'tools');
const TT = '/api/plugins/timetinker';
const KIOSK = '/api/plugin-kiosk/timetinker';
const TABLES = ['campaigns', 'questions', 'participants', 'submissions', 'moderation_actions', 'reveal_events', 'capsules', 'capsule_entries',
  'entry_revisions', 'predictions', 'outcomes', 'votes', 'physical_artifacts', 'artifact_links', 'delivery_queue', 'audit_log'];

const procs = []; const dirs = [];
after(() => {
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* */ } }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(150); } }

async function boot(dataDir, extra = {}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const fd = fs.openSync(path.join(dataDir, 'boot.log'), 'a');
  const env = { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'e2e-tt-restore',
    PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: PLUGINS, PLUGINS_DIR: path.join(dataDir, 'plugins'), TIMETINKER_TICK_MS: '300', ...extra };
  for (const k of ['VIEW_TRUSTED_PROXIES', 'LAN_FENCE', 'LAN_FENCE_SCOPES', 'PLUGIN_DATA_DIR']) delete env[k];
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', fd, fd] });
  procs.push(proc);
  for (let i = 0; i < 160; i++) { try { if ((await fetch(base + '/api/status')).ok) return { proc, base }; } catch { /* */ } await sleep(250); }
  throw new Error('no boot: ' + fs.readFileSync(path.join(dataDir, 'boot.log'), 'utf8').slice(-1500));
}
async function stop(proc) { await new Promise((r) => { proc.once('exit', r); proc.kill('SIGTERM'); setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* */ } }, 5000); }); }
function enable(dataDir) {
  const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
  db.prepare("INSERT INTO plugin_state (id, enabled, settings, updated_at) VALUES ('timetinker', 1, ?, strftime('%s','now')) ON CONFLICT(id) DO UPDATE SET enabled = 1, settings = excluded.settings").run(JSON.stringify({ kiosk_networks: 'loopback' }));
  db.close();
}
function api(base, who) {
  return async (method, p, body, headers = {}) => {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (who) { h.Authorization = `Bearer ${who.token}`; h['X-Workspace-Id'] = who.ws; }
    const r = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
    return { status: r.status, body: j };
  };
}
async function register(base, name) {
  const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@restore.test`, password: 'Passw0rd123!x', name }) });
  const b = await r.json();
  return { token: b.token, ws: b.current_workspace_id, id: b.user.id, email: b.user.email };
}
function pluginCounts(dir) {
  const db = new Database(path.join(dir, 'timetinker.db'), { readonly: true });
  try {
    const o = {};
    for (const t of TABLES) o[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    o.sample = db.prepare('SELECT id, created_at, moderation, visibility, receipt_hash FROM submissions ORDER BY created_at, id').all();
    o.links = db.prepare('SELECT a.serial, l.target_id FROM artifact_links l JOIN physical_artifacts a ON a.id = l.artifact_id ORDER BY a.serial, l.target_id').all();
    return o;
  } finally { db.close(); }
}
const kh = (code) => ({ 'X-TimeTinker-Key': code, 'X-TimeTinker-Participant': crypto.randomBytes(24).toString('base64url') });

describe('TimeTinker disaster recovery', () => {
  const A = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-dr-a-'));
  dirs.push(A);
  let srvA; let alice; let bob; let call; let codes; let main; let pending; let receipts; let capsuleId; let backupDir; let coreCopy;

  before(async () => {
    const s0 = await boot(A); await stop(s0.proc); enable(A);
    srvA = await boot(A);
    alice = await register(srvA.base, 'alice');
    bob = await register(srvA.base, 'bob');
    call = api(srvA.base, alice);
    main = (await call('POST', TT + '/campaigns', { template: 'cyphercon', base_url: 'http://192.168.1.50:3001', settings: { voting_enabled: true } })).body;
    await call('POST', TT + `/campaigns/${main.id}/transition`, { to: 'collecting' });
    codes = (await call('GET', TT + `/campaigns/${main.id}/codes`)).body;
    const q = (await call('GET', TT + `/campaigns/${main.id}/questions`)).body.questions;
    const batch = (await call('POST', TT + '/artifacts/batches', { prefix: 'CC27-FN', count: 5 })).body;
    receipts = [];
    for (const [i, vis] of ['public_attributed', 'public_anonymous', 'private', 'event_display', 'public_anonymous'].entries()) {
      const r = await call('POST', KIOSK + '/submissions', { question_id: q[i].id, text: `DR-ENTRY-${i}`, visibility: vis, consent_public: vis !== 'private', display_name: 'h' + i,
        artifact: i === 0 ? { serial: batch.items[0].serial, claim_code: batch.items[0].claim_code } : undefined }, kh(codes.submit_code));
      assert.equal(r.status, 201, JSON.stringify(r.body));
      receipts.push(r.body.receipt);
    }
    const subs = (await call('GET', TT + `/campaigns/${main.id}/submissions?visibility=public`)).body.items;
    await call('POST', TT + '/moderation', { ids: subs.filter((s) => !s.text.endsWith('4')).map((s) => s.id), action: 'approve' });
    await call('POST', TT + '/moderation', { ids: subs.filter((s) => s.text.endsWith('4')).map((s) => s.id), action: 'reject', reason: 'dr test' });
    // Reveal it now-ish so outcomes and votes can be recorded before the backup.
    await call('PATCH', TT + `/campaigns/${main.id}`, { closes_at: new Date(Date.now() + 800).toISOString(), reveal_at: new Date(Date.now() + 1500).toISOString() });
    assert.ok(await until(async () => (await call('GET', TT + `/campaigns/${main.id}`)).body.status === 'revealed'));
    const preds = (await call('GET', TT + `/campaigns/${main.id}/predictions`)).body.predictions.filter((p) => p.prediction);
    await call('POST', TT + `/predictions/${preds[0].id}/outcome`, { actual_text: 'it happened', verdict: 'correct' });
    for (let i = 0; i < 3; i++) await call('POST', KIOSK + '/votes', { prediction_id: preds[0].id, category: 'correct' }, kh(codes.submit_code));
    // A second campaign whose reveal is still in the future: it must reveal on time on the restored server.
    pending = (await call('POST', TT + '/campaigns', { template: 'christmas', reveal_at: new Date(Date.now() + 25000).toISOString(), base_url: 'http://192.168.1.50:3001' })).body;
    await call('POST', TT + `/campaigns/${pending.id}/transition`, { to: 'scheduled' });
    // Alice's private capsule.
    const cap = (await call('POST', TT + '/capsules', { title: 'Alice private', reveal_at: new Date(Date.now() + 86400000).toISOString() })).body;
    capsuleId = cap.id;
    await call('POST', TT + `/capsules/${cap.id}/entries`, { text: 'ALICE-ONLY' });

    // Backups: the plugin tool while A is RUNNING, then the core DB (stopped, as backup.sh would snapshot it).
    backupDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-dr-bk-')), 'tt');
    dirs.push(path.dirname(backupDir));
    execFileSync(process.execPath, [path.join(TOOLS, 'backup.js'), '--data-dir', A, '--out', backupDir], { cwd: ROOT });
    await stop(srvA.proc);
    coreCopy = path.join(path.dirname(backupDir), 'core.db');
    const core = new Database(path.join(A, 'db', 'remote_display.db'));
    core.prepare('VACUUM INTO ?').run(coreCopy);
    core.close();
  });

  test('the backup directory is private and self-describing', () => {
    assert.equal(fs.statSync(backupDir).mode & 0o077, 0);
    for (const f of ['timetinker.db', 'secret.key', 'manifest.json']) assert.equal(fs.statSync(path.join(backupDir, f)).mode & 0o077, 0, f);
    const m = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
    assert.equal(m.format, 'timetinker-dr-backup');
    assert.equal(m.counts.submissions, 5);
    assert.ok(!JSON.stringify(m).includes('DR-ENTRY'), 'the manifest carries counts, not content');
  });

  test('full restore into a clean environment: same records, same codes, same receipts, reveals on time', async () => {
    const B = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-dr-b-'));
    dirs.push(B);
    fs.mkdirSync(path.join(B, 'db'), { recursive: true });
    fs.copyFileSync(coreCopy, path.join(B, 'db', 'remote_display.db'));
    execFileSync(process.execPath, [path.join(TOOLS, 'restore.js'), '--from', backupDir, '--data-dir', B], { cwd: ROOT });
    const before = pluginCounts(path.join(A, 'plugin-data', 'timetinker'));
    const restored = pluginCounts(path.join(B, 'plugin-data', 'timetinker'));
    assert.deepEqual(restored, before, 'every table, timestamp, state, receipt hash and coin link');
    const srvB = await boot(B);
    try {
      const callB = api(srvB.base, alice);
      const camp = await callB('GET', TT + `/campaigns/${main.id}`);
      assert.equal(camp.status, 200, 'same ids, same workspace ownership');
      assert.equal(camp.body.status, 'revealed');
      // Old printed QR code and display code still work (secret restored).
      const kc = await callB('GET', KIOSK + '/campaign', undefined, kh(codes.submit_code));
      assert.equal(kc.status, 200);
      const feed = await callB('GET', KIOSK + `/display?k=${codes.display_code}`);
      assert.deepEqual(feed.body.entries.map((e) => e.text).sort(), ['DR-ENTRY-0', 'DR-ENTRY-1', 'DR-ENTRY-3']);
      // Receipts
      const r0 = await callB('POST', KIOSK + '/receipt', { code: receipts[0] }, kh(codes.submit_code));
      assert.equal(r0.body.text, 'DR-ENTRY-0');
      const r2 = await callB('POST', KIOSK + '/receipt', { code: receipts[2] }, kh(codes.submit_code));
      assert.equal(r2.body.shown_publicly, false);
      // Votes, outcomes, moderation history, audit
      const lb = await callB('GET', TT + `/campaigns/${main.id}/leaderboard`);
      assert.equal(lb.body.leaderboard[0].votes.correct, 3);
      const audit = await callB('GET', TT + '/audit');
      assert.ok(audit.body.audit.some((a) => a.action === 'moderation.reject'));
      // Owner-only capsule: Alice yes, Bob no.
      assert.equal((await callB('GET', TT + `/capsules/${capsuleId}`)).status, 200);
      assert.equal((await api(srvB.base, bob)('GET', TT + `/capsules/${capsuleId}`)).status, 404);
      // The pending reveal happens on time on the restored server, once.
      const ok = await until(async () => (await callB('GET', TT + `/campaigns/${pending.id}`)).body.status === 'revealed', 40000);
      assert.ok(ok, 'pending reveal happened');
      const ev = (await callB('GET', TT + '/reveals')).body.past.filter((e) => e.target_id === pending.id && e.action === 'reveal');
      assert.equal(ev.length, 1);
    } finally { await stop(srvB.proc); }
  });

  test('restore without secret.key: receipts survive, codes must be replaced', async () => {
    const C = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-dr-c-'));
    dirs.push(C);
    const noSecret = path.join(path.dirname(backupDir), 'tt-nosecret');
    fs.mkdirSync(noSecret, { mode: 0o700 });
    fs.copyFileSync(path.join(backupDir, 'timetinker.db'), path.join(noSecret, 'timetinker.db'));
    const m = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
    delete m.files['secret.key'];
    fs.writeFileSync(path.join(noSecret, 'manifest.json'), JSON.stringify(m));
    fs.mkdirSync(path.join(C, 'db'), { recursive: true });
    fs.copyFileSync(coreCopy, path.join(C, 'db', 'remote_display.db'));
    execFileSync(process.execPath, [path.join(TOOLS, 'restore.js'), '--from', noSecret, '--data-dir', C], { cwd: ROOT, stdio: 'pipe' });
    const srvC = await boot(C);
    try {
      const callC = api(srvC.base, alice);
      assert.equal((await callC('GET', KIOSK + '/campaign', undefined, kh(codes.submit_code))).status, 401, 'old printed codes no longer verify');
      const fresh = (await callC('POST', TT + `/campaigns/${main.id}/rotate-codes`)).body;
      const r = await callC('POST', KIOSK + '/receipt', { code: receipts[1] }, kh(fresh.submit_code));
      assert.equal(r.status, 200, 'receipts are hashes, independent of the secret');
      assert.equal(r.body.text, 'DR-ENTRY-1');
      assert.equal((await callC('GET', KIOSK + `/display?k=${fresh.display_code}`)).status, 200);
    } finally { await stop(srvC.proc); }
  });

  test('plugin data restored next to the WRONG core database is kept, not swept', async () => {
    const D = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-dr-d-'));
    dirs.push(D);
    const s0 = await boot(D); await stop(s0.proc); enable(D);   // a fresh core: none of A's workspaces
    execFileSync(process.execPath, [path.join(TOOLS, 'restore.js'), '--from', backupDir, '--data-dir', D], { cwd: ROOT });
    const srvD = await boot(D, { TIMETINKER_SWEEP_MS: '500' });
    await sleep(2500);   // the sweep has run
    await stop(srvD.proc);
    const after = pluginCounts(path.join(D, 'plugin-data', 'timetinker'));
    assert.equal(after.submissions, 5, 'nothing deleted');
    assert.match(fs.readFileSync(path.join(D, 'boot.log'), 'utf8'), /all \d+ workspace\(s\) with TimeTinker data are missing/);
  });

  test('restore refuses a tampered backup and keeps the current data aside', async () => {
    const E = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-dr-e-'));
    dirs.push(E);
    const bad = path.join(path.dirname(backupDir), 'tt-bad');
    fs.cpSync(backupDir, bad, { recursive: true });
    fs.appendFileSync(path.join(bad, 'timetinker.db'), 'x');
    assert.throws(() => execFileSync(process.execPath, [path.join(TOOLS, 'restore.js'), '--from', bad, '--data-dir', E], { cwd: ROOT, stdio: 'pipe' }), /checksum/);
    fs.mkdirSync(path.join(E, 'plugin-data', 'timetinker'), { recursive: true });
    fs.writeFileSync(path.join(E, 'plugin-data', 'timetinker', 'marker'), 'old');
    execFileSync(process.execPath, [path.join(TOOLS, 'restore.js'), '--from', backupDir, '--data-dir', E], { cwd: ROOT, stdio: 'pipe' });
    const aside = fs.readdirSync(path.join(E, 'plugin-data')).find((f) => f.startsWith('timetinker.pre-restore-'));
    assert.ok(aside && fs.existsSync(path.join(E, 'plugin-data', aside, 'marker')), 'previous data moved aside, not deleted');
  });
});
