'use strict';
/* roku/tools/keep-open.py (#1303) against pretend Rokus: opens the app when the Roku closed it, and leaves a person alone. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const TOOL = path.join(__dirname, '..', '..', 'roku', 'tools', 'keep-open.py');
const havePython = spawnSync('python3', ['--version']).status === 0;
const servers = [];
after(() => servers.forEach((s) => s.close()));

const APPS = '<apps><app id="12" type="appl" version="1">Netflix</app><app id="839201" subtype="sdka" type="appl" version="3.6.1">ScreenTinker</app></apps>';
async function roku(state) {
  const s = http.createServer((req, res) => {
    state.asked.push(`${req.method} ${req.url}`);
    if (state.refuse) { res.writeHead(403); return res.end(); }
    if (req.method === 'POST' && req.url.startsWith('/launch/')) { if (!state.closesAtOnce) state.app = [req.url.slice(8), 'ScreenTinker']; return res.end(); }
    if (req.url === '/query/apps') return res.end(state.apps || APPS);
    if (req.url === '/query/active-app') return res.end(`<active-app><app${state.app[0] ? ` id="${state.app[0]}"` : ''}>${state.app[1]}</app></active-app>`);
    if (req.url === '/query/device-info') return res.end(`<device-info><power-mode>${state.power || 'PowerOn'}</power-mode></device-info>`);
    res.writeHead(404); res.end();
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); servers.push(s);
  return `127.0.0.1:${s.address().port}`;
}
const run = (...args) => new Promise((ok) => { let out = ''; const c = spawn('python3', [TOOL, ...args], { env: { ...process.env, http_proxy: 'http://127.0.0.1:9' } }); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; }); c.on('close', (code) => ok({ code, out })); });
const launches = (s) => s.asked.filter((x) => x.startsWith('POST'));

test('keep-open', { skip: !havePython && 'no python3' }, async (t) => {
  await t.test('closed: found by name and opened, with nothing added to the address', async () => {
    const s = { app: ['', 'Roku'], asked: [] }; const r = await run(await roku(s), '--once');
    assert.equal(r.code, 0, r.out); assert.deepEqual(launches(s), ['POST /launch/839201']); assert.match(r.out, /was closed, opened it again/);
  });
  await t.test('open: only asked', async () => {
    const s = { app: ['839201', 'ScreenTinker'], asked: [] }; await run(await roku(s), '--once'); assert.deepEqual(launches(s), []);
  });
  await t.test('another app stays open, unless told otherwise', async () => {
    const s = { app: ['12', 'Netflix'], asked: [] }, a = await roku(s);
    assert.match((await run(a, '--once')).out, /Netflix is open, left alone/); assert.deepEqual(launches(s), []);
    await run(a, '--once', '--always'); assert.equal(launches(s).length, 1);
  });
  await t.test('a TV that is off stays off, unless told otherwise', async () => {
    const s = { app: ['', 'Roku'], power: 'DisplayOff', asked: [] }, a = await roku(s);
    assert.match((await run(a, '--once')).out, /TV is off/); assert.deepEqual(launches(s), []);
    await run(a, '--once', '--wake'); assert.equal(launches(s).length, 1);
  });
  await t.test('says what to do when the Roku refuses, and goes on to the next one', async () => {
    const no = { app: ['', 'Roku'], refuse: true, asked: [] }, yes = { app: ['', 'Home'], asked: [] };
    const r = await run(await roku(no), '127.0.0.1:1', await roku(yes), '--once');
    assert.match(r.out, /Control by mobile apps/); assert.match(r.out, /cannot be reached/); assert.equal(launches(yes).length, 1);
  });
  await t.test('not installed is said; a sideloaded one is found', async () => {
    const s = { app: ['', 'Roku'], apps: '<apps><app id="12">Netflix</app></apps>', asked: [] };
    assert.match((await run(await roku(s), '--once')).out, /not installed/); assert.deepEqual(launches(s), []);
    const d = { app: ['', 'Roku'], apps: '<apps><app id="dev">ScreenTinker (dev)</app></apps>', asked: [] };
    await run(await roku(d), '--once'); assert.deepEqual(launches(d), ['POST /launch/dev']);
  });
  await t.test('a Roku that closes it again at once is tried less and less', () => {
    const code = `import importlib.util,sys,argparse\ns=importlib.util.spec_from_file_location("k",${JSON.stringify(TOOL)});k=importlib.util.module_from_spec(s);s.loader.exec_module(k)\nn=[]\nk.ask=lambda h,p,post=False,timeout=8:(n.append(i) if post else None) or ('<app>Roku</app>' if 'active' in p else '<power-mode>PowerOn</power-mode>')\nr=k.Roku("x",argparse.Namespace(app="ScreenTinker",app_id="1",always=False,wake=False),lambda t:None)\nfor i in range(1,201): r.look()\nprint(n)`;
    const out = JSON.parse(spawnSync('python3', ['-c', code], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }).stdout);
    assert.deepEqual(out.slice(0, 7), [1, 2, 3, 4, 5, 7, 11]); assert.ok(out.length < 20, String(out));
  });
});
