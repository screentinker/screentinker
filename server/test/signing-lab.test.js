'use strict';
// Signed content end to end, on a throwaway lab with test keys (ops/signing-lab/lab.js): the signer's rules, our own widget pages, the lock
// service, and the real Samsung and LG player pages in Chrome against a server that turns hostile. Each script is also useful by hand.
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn, spawnSync } = require('node:child_process');
const { SKIP } = require('./helpers/web-player-e2e'), Lab = require('../../ops/signing-lab/lab');
const python = spawnSync('python3', ['--version'], { stdio: 'ignore' }).status === 0;
let dir;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-lab-')); Lab.make(dir); });
after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
const run = (...a) => new Promise((ok) => { const p = spawn(process.execPath, [`${dir}/test/${a[0]}.js`, ...a.slice(1)], { cwd: dir }); let out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d)); const t = setTimeout(() => p.kill('SIGKILL'), 240000); p.on('exit', (code) => { clearTimeout(t); ok({ code, out }); }); });
const passes = async (...a) => { const r = await run(...a); assert.equal(r.code, 0, r.out.split('\n').filter((l) => !/^PASS/.test(l)).join('\n').slice(-3000)); };

test('the signer limits new widget code, and knows our own', () => passes('pages-limit'));
test('every widget page we make is recognised as ours', () => passes('pages-list'));
test('screens report what they refuse, and one mail comes of it', () => passes('refusals'));
test('commands are judged alike by the Samsung, Pi and Android checkers', { skip: !python && 'needs python3' }, async () => { await run('commands', 'vectors'); await passes('commands'); });
test('the LG shell obeys the lock', { skip: SKIP }, () => passes('webos'));
test('the Samsung player against a hostile server', { skip: SKIP }, () => passes('tizen'));
// The web player's page packed with its checks: what the iPhone/iPad, Vega and BrightSign apps start (scripts/build-signed-player.js).
for (const [shell, port] of [['ios', 4710], ['brightsign', 4730]]) test(`the packed web player on ${shell} against a hostile server`, { skip: SKIP }, () => Promise.all([passes('packed', `shell=${shell}`, 'part=files', `port=${port}`), passes('packed', `shell=${shell}`, 'part=pages', `port=${port + 10}`)]));
