'use strict';

/*
 * Organization import (lib/trust/import-restore.js) and "Kiosk: <name>" webpage widgets, the
 * organization-import side of #1045. A kiosk page reaches a screen through a webpage widget framing
 * /api/kiosk/<page id>/render. The general id rewrite moved a page id that is in the archive, but
 *   - an absolute render URL kept the SOURCE server's origin, so on another server it framed nothing;
 *   - a relative URL to a platform template page (workspace_id NULL, never exported) had its id
 *     replaced by a fresh one that names nothing, so the widget lost its template.
 * Now: pages in the archive are relinked (made relative where the renderer accepts it), a template
 * id is kept only when it IS a template page on this server, and every other id in a render URL is
 * still replaced (fail-closed: an archive is attacker-controlled and must not reach another
 * organization's page). Other widget types are not touched.
 *
 * A real organization export, uploaded and restored through the real routes.
 */
process.env.DATA_DIR = require('path').join(require('os').tmpdir(), 'st-org-import-kiosk-' + process.pid + '-' + Date.now());
process.env.JWT_SECRET = 'test-secret-org-import-kiosk';
process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const exporter = require('../lib/trust/export');
const imp = require('../lib/trust/import');

const U = { owner: 'u-oik-owner', imp: 'u-oik-imp', other: 'u-oik-other' };
for (const [k, uid] of Object.entries(U)) {
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name,plan_id) VALUES (?,?,'$2a$10$HASHHASH','user',?,'enterprise')").run(uid, `${k}@oik.local`, k);
}
db.prepare("INSERT OR IGNORE INTO plans (id,name,display_name,max_devices,max_storage_mb) VALUES ('enterprise','enterprise','Enterprise',-1,-1)").run();
db.prepare("UPDATE users SET plan_id = 'enterprise'").run();
for (const [o, owner, ws] of [['org-k', U.owner, 'ws-k'], ['org-o', U.other, 'ws-o'], ['org-i', U.imp, 'ws-i']]) {
  db.prepare('INSERT INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(o, o, owner);
  db.prepare('INSERT INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(ws, o, ws);
  db.prepare("INSERT INTO organization_members (organization_id,user_id,role) VALUES (?,?,'org_owner')").run(o, owner);
  db.prepare("INSERT INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_admin')").run(ws, owner);
}

const id = () => crypto.randomUUID();
const C1 = id(), K1 = id(), TPL = id(), KO = id(), GHOST = id(), FOREIGN = id(), EXT = id();
fs.mkdirSync(config.contentDir, { recursive: true });
fs.writeFileSync(path.join(config.contentDir, `${C1}.png`), 'KIOSK-LOGO');
db.prepare("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,file_size) VALUES (?,?,'ws-k','logo.png',?,'image/png',10)").run(C1, U.owner, `${C1}.png`);
// The organization's own kiosk page, its logo an uploaded file.
db.prepare("INSERT INTO kiosk_pages (id,user_id,workspace_id,name,config) VALUES (?,?,'ws-k','Lobby',?)")
  .run(K1, U.owner, JSON.stringify({ title: 'Lobby', logoUrl: `/uploads/content/${C1}.png`, buttons: [] }));
// A platform template page (shared with every workspace) and another organization's page.
db.prepare("INSERT INTO kiosk_pages (id,user_id,workspace_id,name,config) VALUES (?,?,NULL,'Template','{}')").run(TPL, U.other);
db.prepare("INSERT INTO kiosk_pages (id,user_id,workspace_id,name,config) VALUES (?,?,'ws-o','Other org page','{}')").run(KO, U.other);

const WIDGETS = {
  rel: { type: 'webpage', config: { url: `/api/kiosk/${K1}/render`, zoom: 100 } },
  abs: { type: 'webpage', config: { url: `https://old.example.com/api/kiosk/${K1}/render?lang=en` } },
  absEnd: { type: 'webpage', config: { url: `http://10.0.0.5:3001/api/kiosk/${K1}/render` } },
  absFrag: { type: 'webpage', config: { url: `https://old.example.com/api/kiosk/${K1}/render#top` } },
  absSlash: { type: 'webpage', config: { url: `https://old.example.com/api/kiosk/${K1}/render/` } },
  absUpper: { type: 'webpage', config: { url: `https://old.example.com/api/kiosk/${K1.toUpperCase()}/render` } },
  tpl: { type: 'webpage', config: { url: `/api/kiosk/${TPL}/render`, note: `ref ${FOREIGN}` } },
  otherOrg: { type: 'webpage', config: { url: `/api/kiosk/${KO}/render` } },
  ghost: { type: 'webpage', config: { url: `/api/kiosk/${GHOST}/render` } },
  plainPage: { type: 'webpage', config: { url: `https://example.com/a/${EXT}` } },
  clock: { type: 'clock', config: { format: '24h', tz: 'Europe/Lisbon' } },
  textTpl: { type: 'text', config: { text: `/api/kiosk/${TPL}/render` } },
};
// Too deeply nested to walk (Restorer.deep() overflows), with an archive id, ids from outside it and
// a URL in the text that used to exempt the whole value from the fail-closed rule. The export cannot
// write such a config (it overflows there too), so the archive is edited by hand, as an attacker
// would: the widget rows carry the deep config and the manifest's digests are recomputed.
const DEEP = 20000;
const deepConfig = (head) => `{${head},"pad":${'['.repeat(DEEP)}${']'.repeat(DEEP)}}`;
const DEEP_RAW = {
  deepPage: deepConfig(`"url":"/api/kiosk/${KO}/render","note":"see https://example.com/x","logo":"/uploads/content/${C1}.png"`),
  deepClock: deepConfig(`"format":"24h","ref":"${FOREIGN} https://example.com/${EXT}","logo":"${C1}"`),
};
WIDGETS.deepPage = { type: 'webpage', config: { placeholder: 'deepPage' } };
WIDGETS.deepClock = { type: 'clock', config: { placeholder: 'deepClock' } };
const raws = {};
for (const [name, w] of Object.entries(WIDGETS)) {
  raws[name] = JSON.stringify(w.config);
  db.prepare("INSERT INTO widgets (id,user_id,workspace_id,widget_type,name,config) VALUES (?,?,'ws-k',?,?,?)").run(id(), U.owner, w.type, name, raws[name]);
}

const app = express();
app.use(express.json());
const fakeNs = { sent: [], adapter: { rooms: new Map() }, to() { return { emit: () => {} }; } };
app.set('io', { of: () => fakeNs });
app.use('/api/org-import', requireAuth, resolveTenancy, require('../routes/org-import'));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

async function call(method, p, body, { raw = null, headers = {} } = {}) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U.imp);
  const h = { ...headers, Authorization: `Bearer ${generateToken(user, 'ws-i')}` };
  if (raw) h['Content-Type'] = 'application/octet-stream'; else if (body) h['Content-Type'] = 'application/json';
  const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: h, body: raw || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, text };
}
async function waitJob(jobId, statuses, ms = 30000) {
  const until = Date.now() + ms;
  for (;;) {
    await imp.runQueue();
    const j = imp.getJob(db, jobId);
    if (statuses.includes(j.status)) return j;
    if (Date.now() > until) throw new Error(`job ${jobId} stuck in ${j.status}: ${j.error}`);
    await new Promise((r) => setTimeout(r, 30));
  }
}

async function withDeepConfigs(file) {
  const unzipper = require('unzipper');
  const dir = await unzipper.Open.file(file);
  const entries = [];
  for (const f of dir.files) if (f.type !== 'Directory') entries.push({ name: f.path, data: await f.buffer() });
  const tbl = entries.find((e) => e.name === 'tables/widgets.jsonl');
  const lines = tbl.data.toString('utf8').split('\n').map((line) => {
    if (!line) return line;
    const row = JSON.parse(line);
    if (DEEP_RAW[row.name]) row.config = DEEP_RAW[row.name];
    return JSON.stringify(row);
  });
  tbl.data = Buffer.from(lines.join('\n'));
  const man = entries.find((e) => e.name === 'manifest.json');
  const m = JSON.parse(man.data.toString('utf8'));
  m.integrity.entries[tbl.name] = { ...m.integrity.entries[tbl.name], sha256: crypto.createHash('sha256').update(tbl.data).digest('hex'), bytes: tbl.data.length };
  man.data = Buffer.from(JSON.stringify(m));
  const out = path.join(process.env.DATA_DIR, 'deep.zip');
  const { ZipArchive } = require('archiver');
  const a = new ZipArchive({ zlib: { level: 1 } });
  const ws = fs.createWriteStream(out);
  const done = new Promise((r, j) => { ws.on('close', r); a.on('error', j); });
  a.pipe(ws);
  for (const e of entries) a.append(e.data, { name: e.name });
  await a.finalize();
  await done;
  return out;
}

let imported = null;   // { widgets: name -> row, page }
async function importOrg() {
  if (imported) return imported;
  const eid = exporter.request({ db, kind: 'org', orgId: 'org-k', userId: U.owner });
  await exporter.runQueue(db);
  const ex = db.prepare('SELECT * FROM data_exports WHERE id = ?').get(eid);
  assert.equal(ex.status, 'ready', ex.error);
  const buf = fs.readFileSync(await withDeepConfigs(exporter.filePath(ex)));
  const c = await call('POST', '/api/org-import/jobs', { source: 'upload', bytes: buf.length, file_name: 'k.zip' });
  assert.equal(c.status, 201, c.text);
  const up = await call('PATCH', `/api/org-import/jobs/${c.json.id}/upload`, null, { raw: buf, headers: { 'Upload-Offset': '0' } });
  assert.equal(up.status, 200, up.text);
  const scanned = await waitJob(c.json.id, ['scanned', 'refused']);
  assert.equal(scanned.status, 'scanned', scanned.error);
  const r = await call('POST', `/api/org-import/jobs/${c.json.id}/restore`, { target: { mode: 'new' } });
  assert.equal(r.status, 202, r.text);
  const done = await waitJob(c.json.id, ['done', 'failed', 'partial']);
  assert.equal(done.status, 'done', done.error);
  const ws = db.prepare('SELECT id FROM workspaces WHERE organization_id = ?').get(done.organization_id).id;
  const widgets = Object.fromEntries(db.prepare('SELECT * FROM widgets WHERE workspace_id = ?').all(ws).map((w) => [w.name, w]));
  const page = db.prepare('SELECT * FROM kiosk_pages WHERE workspace_id = ?').get(ws);
  const content = db.prepare("SELECT * FROM content WHERE workspace_id = ? AND filename = 'logo.png'").get(ws);
  imported = { widgets, page, content, ws };
  return imported;
}
const urlOf = (w) => JSON.parse(w.config).url;

test('the imported page is a new copy and its uploaded logo names the imported content', async () => {
  const { page, content } = await importOrg();
  assert.ok(page && page.id !== K1);
  assert.ok(content && content.id !== C1);
  assert.equal(JSON.parse(page.config).logoUrl, `/uploads/content/${content.id}.png`);
});

test('a relative kiosk widget frames the imported page', async () => {
  const { widgets, page } = await importOrg();
  assert.equal(urlOf(widgets.rel), `/api/kiosk/${page.id}/render`);
  assert.equal(JSON.parse(widgets.rel.config).zoom, 100);
});

test('an absolute kiosk URL loses the source origin where the renderer accepts a relative path', async () => {
  const { widgets, page } = await importOrg();
  assert.equal(urlOf(widgets.abs), `/api/kiosk/${page.id}/render?lang=en`);
  assert.equal(urlOf(widgets.absEnd), `/api/kiosk/${page.id}/render`);
  assert.equal(urlOf(widgets.absFrag), `/api/kiosk/${page.id}/render`, 'the fragment goes with the origin');
  assert.equal(urlOf(widgets.absUpper), `/api/kiosk/${page.id}/render`, 'an id written in capitals is the same page');
  // "/render/" made relative would fail the renderer's check, so the origin stays (as in #1045).
  assert.equal(urlOf(widgets.absSlash), `https://old.example.com/api/kiosk/${page.id}/render/`);
});

test('a platform template page that exists here keeps its id; other ids in the same config are still replaced', async () => {
  const { widgets } = await importOrg();
  assert.equal(urlOf(widgets.tpl), `/api/kiosk/${TPL}/render`);
  const note = JSON.parse(widgets.tpl.config).note;
  assert.ok(!note.includes(FOREIGN), 'an id outside the archive and outside the render URL is not kept');
  assert.match(note, /^ref [0-9a-f-]{36}$/);
});

test('⚠️ fail-closed: another organization\'s page or an unknown id in a render URL names nothing', async () => {
  // KO exists on this server but in a workspace: the template allowance (workspace_id IS NULL) does
  // not cover it, so it gets the general rule like an id that exists nowhere.
  const { widgets } = await importOrg();
  for (const [name, was] of [['otherOrg', KO], ['ghost', GHOST]]) {
    const m = /^\/api\/kiosk\/([0-9a-f-]{36})\/render$/.exec(urlOf(widgets[name]));
    assert.ok(m, `${name}: ${urlOf(widgets[name])}`);
    assert.notEqual(m[1], was, `${name} keeps no foreign id`);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM kiosk_pages WHERE id = ?').get(m[1]).n, 0, `${name} frames no page here`);
  }
  for (const w of Object.values(widgets)) assert.ok(!w.config.includes(KO), `${w.name} names no other organization's page`);
});

test('other widgets are untouched: a plain webpage, a clock, and a non-webpage widget naming a kiosk URL', async () => {
  const { widgets } = await importOrg();
  assert.equal(widgets.plainPage.config, raws.plainPage, 'an external URL keeps its own ids');
  assert.equal(widgets.clock.config, raws.clock);
  // Not a webpage widget: the general rule applies, exactly as before.
  assert.ok(!widgets.textTpl.config.includes(TPL));
});

test('⚠️ a config too deep to walk still imports, and fails closed: ids outside the archive are replaced even next to a URL', async () => {
  const { widgets, content } = await importOrg();
  assert.doesNotThrow(() => JSON.parse(DEEP_RAW.deepPage), 'the archived config is valid JSON');
  for (const name of ['deepPage', 'deepClock']) {
    const w = widgets[name];
    assert.ok(w, `${name} was restored`);
    assert.doesNotThrow(() => JSON.parse(w.config), `${name} is still valid JSON`);
    assert.equal(w.config.length, DEEP_RAW[name].length, `${name} keeps its shape (ids are the same length)`);
    assert.ok(w.config.includes(content.id) && !w.config.includes(C1), `${name}: the archive's content id is rewritten`);
  }
  assert.ok(!widgets.deepPage.config.includes(KO), 'another organization\'s page is not kept');
  assert.ok(!widgets.deepClock.config.includes(FOREIGN), 'an id outside the archive is replaced');
  assert.ok(!widgets.deepClock.config.includes(EXT), 'no URL exemption when the value cannot be walked');
});
