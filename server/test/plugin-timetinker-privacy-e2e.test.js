'use strict';

/*
 * TimeTinker privacy review (phase 5), against a real server. Marker strings are planted in every
 * kind of content that must stay out of public view (private, sealed, rejected, hidden, unconsented,
 * pending; a personal capsule), plus every secret (receipts, coin claim codes, participant keys, the
 * plugin secret). Then every output a non-owner, a screen, a phone or a log could see is scanned:
 * server log, widget pages, every display-feed page and kind, vote feed, participant responses,
 * dashboard responses for a viewer and an editor, public export, analytics, audit, maintenance. Ends
 * with an account deletion and checks the workspace's TimeTinker data is gone.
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
const procs = []; const dirs = [];
after(() => { for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* */ } } for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(150); } }

const SECRET_MARKERS = ['PRIV-MARKER-7f3a', 'SEALED-MARKER-2b9c', 'REJECT-MARKER-91de', 'HIDDEN-MARKER-44c1', 'NOCONSENT-MARKER-8e02', 'PENDING-MARKER-5d77', 'CAPSULE-MARKER-0aa9', 'ANON-NAME-MARKER-6612'];

describe('TimeTinker privacy review', () => {
  let dataDir; let proc; let base; const U = {};
  const leaks = [];   // [where, marker]
  const secrets = [];
  function scan(where, payload) {
    const s = typeof payload === 'string' ? payload : JSON.stringify(payload);
    for (const m of [...SECRET_MARKERS, ...secrets]) if (s.includes(m)) leaks.push([where, m.slice(0, 24)]);
  }
  async function call(who, method, p, body, headers = {}) {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (who) { h.Authorization = `Bearer ${U[who].token}`; h['X-Workspace-Id'] = U[who].ws; }
    const r = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
    return { status: r.status, body: j, raw: t };
  }
  async function register(name) {
    const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@privacy.test`, password: 'Passw0rd123!x', name }) });
    const b = await r.json();
    U[name] = { token: b.token, ws: b.current_workspace_id, id: b.user.id, email: b.user.email };
  }
  const pk = () => { const k = crypto.randomBytes(24).toString('base64url'); secrets.push(k); return k; };
  let main; let sealed; let codes; let sealedCodes;

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tt-priv-'));
    dirs.push(dataDir);
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    const env = { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'e2e-tt-privacy',
      PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: PLUGINS, PLUGINS_DIR: path.join(dataDir, 'plugins'), TIMETINKER_TICK_MS: '300' };
    for (const k of ['VIEW_TRUSTED_PROXIES', 'LAN_FENCE', 'LAN_FENCE_SCOPES', 'PLUGIN_DATA_DIR']) delete env[k];
    const start = async () => {
      const fd = fs.openSync(path.join(dataDir, 'boot.log'), 'a');
      proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', fd, fd] });
      procs.push(proc);
      for (let i = 0; i < 160; i++) { try { if ((await fetch(base + '/api/status')).ok) return; } catch { /* */ } await sleep(250); }
      throw new Error('no boot');
    };
    await start();
    await new Promise((r) => { proc.once('exit', r); proc.kill('SIGTERM'); });
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    db.prepare("INSERT INTO plugin_state (id, enabled, settings, updated_at) VALUES ('timetinker', 1, ?, strftime('%s','now'))").run(JSON.stringify({ kiosk_networks: 'loopback' }));
    db.close();
    await start();
    await register('alice'); await register('bob'); await register('vera'); await register('eddie');
    const d2 = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    d2.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(U.alice.ws, U.vera.id);
    d2.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(U.alice.ws, U.eddie.id);
    d2.close();
    U.veraA = { ...U.vera, ws: U.alice.ws }; U.eddieA = { ...U.eddie, ws: U.alice.ws };

    // A revealed campaign with every kind of entry.
    main = (await call('alice', 'POST', TT + '/campaigns', { template: 'cyphercon', base_url: base, settings: { voting_enabled: true } })).body;
    await call('alice', 'POST', TT + `/campaigns/${main.id}/transition`, { to: 'collecting' });
    codes = (await call('alice', 'GET', TT + `/campaigns/${main.id}/codes`)).body;
    const qs = (await call('alice', 'GET', TT + `/campaigns/${main.id}/questions`)).body.questions;
    const pred = qs.find((q) => q.kind === 'prediction');
    const batch = (await call('alice', 'POST', TT + '/artifacts/batches', { prefix: 'PRIV', count: 2 })).body;
    for (const it of batch.items) secrets.push(it.claim_code);
    const sub = async (text, vis, consent, name, extra = {}) => {
      const r = await call(null, 'POST', KIOSK + '/submissions', { question_id: pred.id, text, visibility: vis, consent_public: consent, display_name: name, ...extra },
        { 'X-TimeTinker-Key': codes.submit_code, 'X-TimeTinker-Participant': pk() });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      secrets.push(r.body.receipt);
      return r.body;
    };
    await sub('PUBLIC-OK-1 shown', 'public_attributed', true, 'okname', { consent_reuse: true });   // agreed to reuse: portable
    await sub('PUBLIC-OK-2 anon shown', 'public_anonymous', true, 'ANON-NAME-MARKER-6612', { artifact: { serial: batch.items[0].serial, claim_code: batch.items[0].claim_code } });
    await sub('PRIV-MARKER-7f3a', 'private', false, 'p');
    await sub('REJECT-MARKER-91de', 'public_anonymous', true, 'r');
    await sub('HIDDEN-MARKER-44c1', 'public_anonymous', true, 'h');
    await sub('PENDING-MARKER-5d77', 'public_anonymous', true, 'q');
    // An unconsented public entry cannot even be submitted; plant one through an import to test the filter.
    const list = (await call('alice', 'GET', TT + `/campaigns/${main.id}/submissions?limit=50`)).body.items;
    const id = (t) => list.find((x) => x.text && x.text.startsWith(t)).id;
    await call('alice', 'POST', TT + '/moderation', { ids: [id('PUBLIC-OK-1'), id('PUBLIC-OK-2'), id('HIDDEN-MARKER')], action: 'approve' });
    await call('alice', 'POST', TT + '/moderation', { ids: [id('REJECT-MARKER')], action: 'reject' });
    await call('alice', 'POST', TT + '/moderation', { ids: [id('HIDDEN-MARKER')], action: 'hide' });
    const imp = { format: 'timetinker-archive', version: 1, scope: 'backup', campaigns: [{ name: 'imported', status: 'revealed', reveal_at: new Date(Date.now() - 1000).toISOString(),
      questions: [{ id: 'q', text: 'q?' }], entries: [{ question_id: 'q', original_text: 'NOCONSENT-MARKER-8e02', visibility: 'public_anonymous', consent_public: false, moderation: 'approved' }] }] };
    await call('alice', 'POST', TT + '/import', imp);
    await call('alice', 'PATCH', TT + `/campaigns/${main.id}`, { closes_at: new Date(Date.now() + 600).toISOString(), reveal_at: new Date(Date.now() + 1200).toISOString() });
    assert.ok(await until(async () => (await call('alice', 'GET', TT + `/campaigns/${main.id}`)).body.status === 'revealed'));
    // A second campaign still sealed, with an approved public entry.
    sealed = (await call('alice', 'POST', TT + '/campaigns', { template: 'blank', base_url: base, reveal_at: new Date(Date.now() + 86400000).toISOString() })).body;
    await call('alice', 'POST', TT + `/campaigns/${sealed.id}/transition`, { to: 'collecting' });
    sealedCodes = (await call('alice', 'GET', TT + `/campaigns/${sealed.id}/codes`)).body;
    const sq = (await call('alice', 'GET', TT + `/campaigns/${sealed.id}/questions`)).body.questions[0];
    const s1 = await call(null, 'POST', KIOSK + '/submissions', { question_id: sq.id, text: 'SEALED-MARKER-2b9c', visibility: 'public_anonymous', consent_public: true },
      { 'X-TimeTinker-Key': sealedCodes.submit_code, 'X-TimeTinker-Participant': pk() });
    secrets.push(s1.body.receipt);
    const sl = (await call('alice', 'GET', TT + `/campaigns/${sealed.id}/submissions`)).body.items;
    await call('alice', 'POST', TT + '/moderation', { ids: sl.map((x) => x.id), action: 'approve' });
    // Vera's personal capsule.
    const cap = (await call('veraA', 'POST', TT + '/capsules', { title: 'v', reveal_at: new Date(Date.now() + 86400000).toISOString() })).body;
    await call('veraA', 'POST', TT + `/capsules/${cap.id}/entries`, { text: 'CAPSULE-MARKER-0aa9' });
    const secretKey = fs.readFileSync(path.join(dataDir, 'plugin-data', 'timetinker', 'secret.key'));
    secrets.push(secretKey.toString('hex'), secretKey.toString('base64'));
  });
  after(async () => { if (proc) { proc.kill('SIGTERM'); await sleep(500); } });

  test('screens: every feed kind and page, and every widget page', async () => {
    for (const c of [codes, sealedCodes]) {
      for (const kind of ['reveal', 'then_now', 'leaderboard', 'memories', 'countdown', 'participate']) {
        let after = null;
        for (let i = 0; i < 20; i++) {
          const r = await call(null, 'GET', `${KIOSK}/display?kind=${kind}&limit=1${after ? '&after=' + after : ''}&k=${c.display_code}`);
          assert.equal(r.status, 200);
          scan(`feed ${kind}`, r.raw);
          after = r.body.page && r.body.page.next;
          if (!after) break;
        }
      }
      for (const type of ['timetinker-countdown', 'timetinker-participate', 'timetinker-reveal', 'timetinker-then-now', 'timetinker-leaderboard', 'timetinker-memories']) {
        const w = await call('alice', 'POST', '/api/widgets', { name: type, widget_type: type, config: { display_code: c.display_code } });
        scan(`widget ${type}`, await (await fetch(`${base}/api/widgets/${w.body.id}/render?rev=1`)).text());
      }
    }
    const feed = await call(null, 'GET', `${KIOSK}/display?k=${codes.display_code}`);
    assert.deepEqual(feed.body.entries.map((e) => e.text).sort(), ['PUBLIC-OK-1 shown', 'PUBLIC-OK-2 anon shown']);
    assert.equal(feed.body.entries.find((e) => e.text.startsWith('PUBLIC-OK-2')).by, '', 'anonymous: no attribution');
    assert.equal(typeof feed.body.stats.entries, 'number', 'statistics are counts');
  });

  test('phones: participant view, vote feed, receipts', async () => {
    const h = { 'X-TimeTinker-Key': codes.submit_code, 'X-TimeTinker-Participant': pk() };
    scan('participant campaign', (await call(null, 'GET', KIOSK + '/campaign', undefined, h)).raw);
    scan('vote feed', (await call(null, 'GET', KIOSK + '/vote-feed', undefined, h)).raw);
    const r = await call(null, 'POST', KIOSK + '/receipt', { code: 'TT-0000-0000-0000-0000-0000-0000' }, h);
    assert.equal(r.status, 404);
    // A receipt opens only its own entry.
    const sealedReceipt = secrets.find((s) => /^TT-/.test(s));
    const own = await call(null, 'POST', KIOSK + '/receipt', { code: sealedReceipt }, h);
    assert.equal(own.status, 200);
    assert.equal(own.body.text, 'PUBLIC-OK-1 shown', 'the first receipt opens exactly its own entry');
  });

  test('dashboard: a viewer sees no moderation queue, no private text; an editor sees no private text before the reveal', async () => {
    assert.equal((await call('veraA', 'GET', TT + `/campaigns/${main.id}/submissions`)).status, 403);
    for (const p of ['/overview', '/campaigns', `/campaigns/${main.id}`, `/campaigns/${main.id}/analytics`, `/campaigns/${main.id}/leaderboard`, '/reveals', '/capsules', `/campaigns/${main.id}/preview-feed`]) {
      scan(`viewer ${p}`, (await call('veraA', 'GET', TT + p)).raw.replace('CAPSULE-MARKER-0aa9', ''));   // her own capsule list holds no text anyway
    }
    for (const p of [`/campaigns/${sealed.id}/submissions`, `/campaigns/${sealed.id}/predictions`]) {
      const r = await call('eddieA', 'GET', TT + p);
      assert.equal(r.status, 200);
      // An editor moderates public entries before the reveal (that is the job), so SEALED text is visible here by design.
      scan(`editor ${p}`, r.raw.replace(/SEALED-MARKER-2b9c/g, ''));
    }
    const ed = await call('eddieA', 'GET', TT + `/campaigns/${main.id}/submissions?limit=100&visibility=`);
    assert.ok(!ed.raw.includes('PRIV-MARKER-7f3a'), 'an editor never reads private text');
    const adm = await call('alice', 'GET', TT + `/campaigns/${main.id}/submissions?limit=100&visibility=private`);
    assert.ok(adm.raw.includes('PRIV-MARKER-7f3a'), 'a workspace admin reads private text after the reveal (documented)');
    assert.equal((await call('alice', 'GET', TT + `/capsules`)).body.capsules.length, 0, "the owner of the workspace does not see Vera's capsules");
    assert.equal((await call('eddieA', 'GET', TT + '/export?scope=backup')).status, 403, 'backups need a workspace admin');
    assert.equal((await call('eddieA', 'GET', TT + '/maintenance')).status, 403);
  });

  test('exports, analytics, audit and maintenance', async () => {
    const pub = await fetch(base + TT + '/export?scope=public', { headers: { Authorization: `Bearer ${U.alice.token}`, 'X-Workspace-Id': U.alice.ws } });
    const txt = await pub.text();
    scan('public export', txt);
    assert.ok(txt.includes('PUBLIC-OK-1'), 'public, approved, revealed, with reuse consent: in the public archive');
    assert.ok(!txt.includes('PUBLIC-OK-2'), 'public on screens but no reuse consent: never in a portable file (P1)');
    const backup = await (await fetch(base + TT + '/export?scope=backup', { headers: { Authorization: `Bearer ${U.alice.token}`, 'X-Workspace-Id': U.alice.ws } })).text();
    assert.ok(!backup.includes('CAPSULE-MARKER-0aa9'), "another person's capsule is never in a workspace backup");
    for (const s of secrets.filter((x) => !/^(TT-|CLAIM-)/.test(x))) assert.ok(!backup.includes(s), 'no participant keys or plugin secret in a backup');
    scan('analytics', (await call('alice', 'GET', TT + `/campaigns/${main.id}/analytics`)).raw);
    scan('audit', (await call('alice', 'GET', TT + '/audit?limit=200')).raw);
    scan('maintenance', (await call('alice', 'GET', TT + '/maintenance')).raw);
    scan('artifact list', (await call('alice', 'GET', TT + '/artifacts')).raw);
  });

  test('artifact serials alone grant nothing', async () => {
    const r = await call(null, 'POST', KIOSK + '/submissions', { question_id: (await call(null, 'GET', KIOSK + '/campaign', undefined, { 'X-TimeTinker-Key': sealedCodes.submit_code })).body.questions[0].id,
      text: 'claim try', artifact: { serial: 'PRIV-0001' } }, { 'X-TimeTinker-Key': sealedCodes.submit_code, 'X-TimeTinker-Participant': pk() });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'bad_claim');
  });

  test('server log holds no content and no secret', async () => {
    await sleep(500);
    scan('server log', fs.readFileSync(path.join(dataDir, 'boot.log'), 'utf8'));
  });

  test('no leaks anywhere above', () => {
    assert.deepEqual(leaks, []);
  });

  test('deleting an account deletes the TimeTinker data of the workspace that goes with it', async () => {
    const bc = (await call('bob', 'POST', TT + '/campaigns', { template: 'blank', reveal_at: new Date(Date.now() + 86400000).toISOString() })).body;
    assert.ok(bc.id);
    const del = await call('bob', 'DELETE', '/api/auth/me', { confirm: U.bob.email, password: 'Passw0rd123!x' });
    assert.ok(del.status === 200 || del.status === 204, JSON.stringify(del.body));
    const gone = await until(() => {
      const db = new Database(path.join(dataDir, 'plugin-data', 'timetinker', 'timetinker.db'), { readonly: true });
      try { return db.prepare('SELECT COUNT(*) AS n FROM campaigns WHERE workspace_id = ?').get(U.bob.ws).n === 0; } finally { db.close(); }
    });
    assert.ok(gone, "bob's workspace data deleted through the workspace.deleted hook");
    assert.ok((await call('alice', 'GET', TT + '/campaigns')).body.campaigns.length >= 2, "alice's untouched");
  });
});
