'use strict';
// The Samsung manifest names the version INSIDE the .wgt it hands out. Production served a signed 2.5.1 as 30600.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { zipSync, strToU8 } = require('fflate');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'st-wgt-'));
process.env.DATA_DIR = DATA;
delete process.env.TIZEN_WGT_VER;
const wgt = require('../lib/wgt-cache');
const FILE = path.join(DATA, 'ScreenTinker.wgt');
const OWN = wgt.ssspVer(require('../package.json').version);

const config = (version, before = '') => `<?xml version="1.0" encoding="UTF-8"?>
${before}<widget xmlns="http://www.w3.org/ns/widgets"
        id="http://screentinker.com/player" version="${version}" viewmodes="maximized">
    <tizen:application id="A.B" package="A" required_version="2.4"/>
</widget>`;
const put = (files, level = 6) => fs.writeFileSync(FILE, zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level }));
const ver = () => Number(/<ver>(\d+)<\/ver>/.exec(wgt.ssspConfigXml(wgt.refresh()))[1]);

before(() => { fs.mkdirSync(DATA, { recursive: true }); });
after(() => { fs.rmSync(DATA, { recursive: true, force: true }); });

test('an older package is advertised as what it is, and a new one takes over', () => {
  put({ 'index.html': 'x', 'config.xml': config('2.5.1') });
  assert.equal(ver(), 20501);
  assert.equal(wgt.get().release, '2.5.1');
  put({ 'index.html': 'xyz', 'config.xml': config('99.1.2') }, 0);     // stored, not deflated
  assert.equal(ver(), 990102);
});

test('the XML declaration, required_version and comments are not the version', () => {
  put({ 'config.xml': config('2.5.2', '<!-- <widget version="9.9.9"> -->\n') });
  assert.equal(ver(), 20502);
});

test('a file with no readable version falls back to the server version', () => {
  for (const bytes of [Buffer.alloc(1500, 4), Buffer.alloc(0)]) {
    fs.writeFileSync(FILE, bytes);
    assert.equal(ver(), OWN);
    assert.equal(wgt.get().release, null);
  }
  put({ 'index.html': 'no config' }); assert.equal(ver(), OWN);
  put({ 'config.xml': config('2.5') }); assert.equal(ver(), OWN);
});

test('a file made to be slow to read is not', () => {
  const t = Date.now();
  for (const xml of ['<!--' + '--><!--'.repeat(50000), '<?xml ?>' + '<!-- -->'.repeat(50000) + '<other version="9.9.9"/>', '<widget ' + ' version='.repeat(50000)]) {
    put({ 'config.xml': xml });
    assert.equal(ver(), OWN);
  }
  assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
});

test('an unchanged file is not read again', () => {
  put({ 'config.xml': config('2.5.1') });
  const first = wgt.refresh();
  assert.equal(wgt.refresh(), first);
});

test('TIZEN_WGT_VER still wins', () => {
  put({ 'config.xml': config('2.5.1') });
  const r = spawnSync(process.execPath, ['-e', "console.log('V=' + require('./lib/wgt-cache').refresh().version)"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: DATA, TIZEN_WGT_VER: '42' }, encoding: 'utf8' });
  assert.match(r.stdout, /V=42/);
});

test('the download page shows the release, not the integer', () => {
  put({ 'config.xml': config('2.5.1') });
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'download-index.js'), 'utf8');
  assert.match(src, /version: wgt\.release \|\| wgt\.version/);
  assert.equal(wgt.refresh().release, '2.5.1');
});
