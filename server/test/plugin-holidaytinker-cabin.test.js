'use strict';

/*
 * HolidayTinker's Christmas cabin (lib/client/cabin.js, lib/render.js), the parts that need no
 * browser: which widgets carry the artwork, the stocking and embroidery settings, music fields and
 * when an audio item is (not) resolved, 16 first names, damaged or missing artwork, and that the
 * long-cached page carries no names. plugin-holidaytinker-cabin-browser.test.js draws it in Chrome.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const acorn = require('acorn');

const PLUG = path.join(__dirname, '..', '..', 'plugins', 'holidaytinker');
const { loadPacks } = require(path.join(PLUG, 'lib', 'pack-loader'));
const codesLib = require(path.join(PLUG, 'lib', 'codes'));
const { createStore } = require(path.join(PLUG, 'lib', 'storage'));
const { createService, emptyState, normalise } = require(path.join(PLUG, 'lib', 'service'));
const RENDER_PATH = path.join(PLUG, 'lib', 'render.js');
const render = require(RENDER_PATH);

const PACKS = loadPacks(path.join(PLUG, 'packs'));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-cabin-'));
  const store = createStore(() => dir, { emptyState, normalise, flushDelayMs: 5 });
  const codes = codesLib.createCodes(Buffer.alloc(32, 5));
  const svc = createService({ store, packs: PACKS, codes, now: () => Date.now() });
  const id = svc.createExperience('wsA', {});
  const code = () => svc.codesFor(store.load('wsA').experiences.find((e) => e.id === id)).display_code;
  return { store, codes, svc, id, code };
}
const resolved = [];
function page(h, type, cfg = {}, r = render) {
  return r.renderPage({ type, config: { display_code: h.code(), ...cfg }, svc: h.svc, codes: h.codes, packs: PACKS,
    ctx: { escapeHtml: esc, workspaceId: 'wsA', now: new Date(), interpolate: (x) => x, resolveImage: (id) => { resolved.push(id); return `/uploads/content/${id}.mp3`; } } });
}
function cfgOf(html) {
  const m = /var HT_CFG=(\{.*?\});<\/script>/s.exec(html);
  assert.ok(m, 'a live page');
  return JSON.parse(m[1]);
}
const hasArt = (html) => /var HT_ART=\["data:image\/jpeg;base64,\/9j\//.test(html);

describe('cabin: which pages carry the artwork', () => {
  test('fireplace, countdown, the whole experience (on its schedule) and the demo; not the other scenes', () => {
    const h = harness();
    for (const t of ['holidaytinker-fireplace', 'holidaytinker-countdown', 'holidaytinker-experience', 'holidaytinker-demo']) {
      const html = page(h, t);
      assert.ok(hasArt(html), t);
      assert.equal(cfgOf(html).opts.room, true, t);
    }
    for (const t of ['holidaytinker-tree', 'holidaytinker-dashboard', 'holidaytinker-memories', 'holidaytinker-northpole', 'holidaytinker-photos', 'holidaytinker-trivia']) {
      const html = page(h, t);
      assert.equal(hasArt(html), false, t);
      assert.equal(cfgOf(html).opts.room, false, t);
    }
    assert.equal(hasArt(page(h, 'holidaytinker-experience', { scene: 'tree' })), false, 'an experience widget pinned to another scene');
    assert.equal(hasArt(page(h, 'holidaytinker-experience', { scene: 'fireplace' })), true);
  });

  test('switching the cabin off gives the drawn fireplace and backgrounds, and a page without the artwork', () => {
    const h = harness();
    for (const off of [false, 'false']) {
      const html = page(h, 'holidaytinker-fireplace', { cabin: off });
      assert.equal(hasArt(html), false);
      assert.equal(cfgOf(html).opts.room, false);
    }
  });

  test('the artwork is one script, outside the per-render settings, and the page size is what was measured', () => {
    const h = harness();
    const html = page(h, 'holidaytinker-fireplace');
    assert.equal(html.split('var HT_ART=').length, 2, 'once');
    assert.ok(!/data:image/.test(/var HT_CFG=(\{.*?\});<\/script>/s.exec(html)[1]), 'not inside HT_CFG');
    const art = (fs.statSync(path.join(PLUG, 'lib', 'cabin.jpg')).size + fs.statSync(path.join(PLUG, 'lib', 'socks.jpg')).size) * 4 / 3;
    const plain = page(h, 'holidaytinker-fireplace', { cabin: false }).length;
    assert.ok(html.length - plain < art + 1024, `adds the two JPEGs as base64 and little else: ${html.length - plain}`);
    assert.ok(html.length < 1024 * 1024, `under 1 MiB: ${html.length}`);
  });

  test('the cabin engine is ES5, inside the same engine script as before', () => {
    const src = fs.readFileSync(path.join(PLUG, 'lib', 'client', 'cabin.js'), 'utf8');
    assert.doesNotThrow(() => acorn.parse(src, { ecmaVersion: 5 }));
    const h = harness();
    const html = page(h, 'holidaytinker-fireplace');
    assert.ok(html.indexOf('function cabinScene(') > 0 && html.indexOf('function cabinScene(') > html.indexOf('var HT_ART='), 'the artwork is defined before the engine runs');
  });
});

describe('cabin: stockings and embroidery settings', () => {
  test('count 0 to 16 as given, clamped, or blank to follow the names', () => {
    const h = harness();
    const count = (v) => cfgOf(page(h, 'holidaytinker-fireplace', v === undefined ? {} : { sock_count: v })).opts.count;
    for (const n of [0, 1, 2, 3, 4, 6, 8, 9, 12, 16]) assert.equal(count(n), n, `count ${n}`);
    assert.equal(count('9'), 9, 'a number typed as text');
    assert.equal(count(17), 16, 'clamped to 16');
    assert.equal(count(-4), 0, 'clamped to 0');
    assert.equal(count(undefined), -1, 'blank follows the names');
    assert.equal(count(''), -1);
    assert.equal(count('lots'), -1, 'nonsense follows the names');
  });

  test('embroidery: automatic, names, initials or blank; anything else is automatic', () => {
    const h = harness();
    const stitch = (v) => cfgOf(page(h, 'holidaytinker-fireplace', { stitch: v })).opts.stitch;
    for (const v of ['auto', 'name', 'initial', 'blank']) assert.equal(stitch(v), v);
    assert.equal(stitch('<b>'), 'auto');
    assert.equal(stitch(undefined), 'auto');
  });

  test('the fields appear where the cabin does', () => {
    const fields = (t) => render.WIDGETS.find((w) => w.type === t).fields.map((f) => f.name);
    for (const t of ['holidaytinker-fireplace', 'holidaytinker-countdown', 'holidaytinker-experience']) {
      for (const f of ['cabin', 'sock_count', 'stitch']) assert.ok(fields(t).includes(f), `${t} ${f}`);
    }
    assert.equal(fields('holidaytinker-tree').includes('cabin'), false);
    assert.equal(render.WIDGETS.find((w) => w.type === 'holidaytinker-fireplace').fields.find((f) => f.name === 'cabin').default, true, 'on by default (the approved look)');
  });

  test('16 first names are accepted, 17 are refused', () => {
    const h = harness();
    const sixteen = Array.from({ length: 16 }, (_, i) => `Name${i}`);
    h.svc.updateExperience('wsA', h.id, { personalization: { enabled: true, names: sixteen } });
    assert.deepEqual(h.store.load('wsA').experiences[0].personalization.names, sixteen);
    assert.throws(() => h.svc.updateExperience('wsA', h.id, { personalization: { names: [...sixteen, 'One more'] } }));
    assert.deepEqual(h.store.load('wsA').experiences[0].personalization.names, sixteen, 'unchanged after the refusal');
  });

  test('names (long, accented, emoji, right to left) never enter the page a player caches for a year', () => {
    const h = harness();
    const names = ['Bartholomew-Maximilian', 'Zoë', 'Ångström', '李小龍', 'Søren 🎅', 'سارة', 'x'.repeat(30)];
    h.svc.updateExperience('wsA', h.id, { personalization: { enabled: true, names }, household: 'The Testing Household' });
    for (const t of ['holidaytinker-fireplace', 'holidaytinker-countdown', 'holidaytinker-experience', 'holidaytinker-demo']) {
      const html = page(h, t, { stitch: 'name', sock_count: 16 });
      for (const n of names) assert.equal(html.includes(n), false, `${t}: ${n}`);
      // The household label is an operator setting shown on every screen; it is part of the settings
      // snapshot by design (unchanged by the cabin). Personal first names arrive only in the feed.
    }
  });
});

describe('cabin: music settings', () => {
  test('music is off unless an audio item is chosen; mute and volume 0 resolve nothing, so a screen requests nothing', () => {
    const h = harness();
    const id = 'aaaaaaaa-1111-2222-3333-444444444444';
    resolved.length = 0;
    assert.equal(cfgOf(page(h, 'holidaytinker-fireplace')).opts.audio_url, '', 'default: silent');
    assert.equal(resolved.length, 0);
    assert.equal(cfgOf(page(h, 'holidaytinker-fireplace', { audio_content_id: id, mute: true })).opts.audio_url, '');
    assert.equal(cfgOf(page(h, 'holidaytinker-fireplace', { audio_content_id: id, mute: 'true' })).opts.audio_url, '');
    assert.equal(cfgOf(page(h, 'holidaytinker-fireplace', { audio_content_id: id, volume: 0 })).opts.audio_url, '');
    assert.equal(resolved.length, 0, 'not even looked up');
    const on = cfgOf(page(h, 'holidaytinker-fireplace', { audio_content_id: id, volume: 25 })).opts;
    assert.equal(on.audio_url, `/uploads/content/${id}.mp3`);
    assert.equal(on.volume, 0.25);
    assert.equal(cfgOf(page(h, 'holidaytinker-fireplace', { audio_content_id: id, volume: 500 })).opts.volume, 1, 'clamped');
    assert.equal(cfgOf(page(h, 'holidaytinker-experience', { audio_content_id: id })).opts.audio_url, `/uploads/content/${id}.mp3`, 'the whole experience plays it during the fireplace');
    assert.equal(cfgOf(page(h, 'holidaytinker-countdown', { audio_content_id: id })).opts.audio_url, '', 'no music field on other widgets');
    assert.equal(cfgOf(page(h, 'holidaytinker-fireplace', { audio_content_id: 'javascript:alert(1)' })).opts.audio_url, '', 'not an item id');
  });

  test('on a player that keeps the playlist soundtrack itself, the page plays and requests nothing', () => {
    const h = harness();
    const id = 'aaaaaaaa-1111-2222-3333-444444444444';
    resolved.length = 0;
    for (const cfg of [{ radio: 'merry', volume: 30 }, { audio_content_id: id, volume: 30 }]) {
      const html = render.renderPage({ type: 'holidaytinker-fireplace', config: { display_code: h.code(), ...cfg }, svc: h.svc, codes: h.codes, packs: PACKS,
        ctx: { playerAudio: true, escapeHtml: esc, workspaceId: 'wsA', now: new Date(), interpolate: (x) => x, resolveImage: (x) => { resolved.push(x); return `/uploads/content/${x}.mp3`; } } });
      const o = cfgOf(html).opts;
      assert.equal(o.radio_url, '', JSON.stringify(cfg));
      assert.equal(o.audio_url, '', JSON.stringify(cfg));
    }
    assert.equal(resolved.length, 0, 'the library item is not even looked up');
  });

  test('a non-local audio address from the resolver is dropped', () => {
    const h = harness();
    const html = render.renderPage({ type: 'holidaytinker-fireplace', config: { display_code: h.code(), audio_content_id: 'aaaaaaaa-1111' }, svc: h.svc, codes: h.codes, packs: PACKS,
      ctx: { escapeHtml: esc, workspaceId: 'wsA', now: new Date(), interpolate: (x) => x, resolveImage: () => 'data:audio/mp3;base64,AAAA' } });
    assert.equal(cfgOf(html).opts.audio_url, '');
  });

  test('mute is offered with the music, on the fireplace and the whole experience', () => {
    for (const t of ['holidaytinker-fireplace', 'holidaytinker-experience']) {
      const names = render.WIDGETS.find((w) => w.type === t).fields.map((f) => f.name);
      for (const f of ['audio_content_id', 'volume', 'mute']) assert.ok(names.includes(f), `${t} ${f}`);
    }
  });
});

describe('cabin: missing or damaged artwork', () => {
  function freshRender(readFile) {
    const real = fs.readFileSync;
    delete require.cache[RENDER_PATH];
    fs.readFileSync = function (p, ...rest) {
      const s = String(p);
      if (/[\\/]lib[\\/](cabin|socks)\.jpg$/.test(s)) return readFile(s, () => real.call(fs, p, ...rest));
      return real.call(fs, p, ...rest);
    };
    const warn = console.warn;
    console.warn = () => {};
    try {
      const r = require(RENDER_PATH);
      const h = harness();
      return page(h, 'holidaytinker-fireplace', {}, r);
    } finally {
      fs.readFileSync = real;
      console.warn = warn;
      delete require.cache[RENDER_PATH];
      require(RENDER_PATH);
    }
  }

  test('a missing file leaves the drawn fireplace, not a broken plugin', () => {
    const html = freshRender(() => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; });
    assert.equal(hasArt(html), false);
    assert.equal(cfgOf(html).opts.room, false);
    assert.ok(/function Fireplace\(/.test(html), 'the procedural fireplace is in the engine');
  });

  test('a file that is not a JPEG is not embedded', () => {
    const html = freshRender((p, real) => (/socks/.test(p) ? Buffer.from('<svg onload=alert(1)>') : real()));
    assert.equal(hasArt(html), false);
    assert.equal(html.includes('onload=alert'), false);
  });
});

describe('winter artwork and optional connections', () => {
  test('only selected pictures are packaged and the original scenes remain available', () => {
    const h = harness();
    const tree = page(h, 'holidaytinker-tree');
    assert.match(tree, /var HT_WINTER=\{"tree":"data:image\/jpeg;/);
    assert.equal(cfgOf(tree).norad_qr, '');
    assert.doesNotMatch(page(h, 'holidaytinker-tree', { pine_art: false }), /var HT_WINTER=/);
    assert.doesNotMatch(page(h, 'holidaytinker-northpole', { observatory: false }), /var HT_WINTER=/);
    assert.doesNotMatch(page(h, 'holidaytinker-fireplace'), /var HT_WINTER=/);
    const pole = cfgOf(page(h, 'holidaytinker-northpole'));
    assert.equal(pole.norad_embed, false);
    assert.equal(pole.norad_qr, '');
    assert.match(cfgOf(page(h, 'holidaytinker-northpole', { norad: true })).norad_qr, /^data:image\/svg\+xml;base64,/);
    assert.equal(cfgOf(page(h, 'holidaytinker-northpole', { norad: false })).norad_qr, '');
  });
  test('only named stations and explicit opt-in, never muted or zero volume', () => {
    const h = harness();
    for (const name of ['tree','northpole','fireplace','countdown','experience']) {
      const widget = 'holidaytinker-' + name;
      for (const cfg of [{}, { radio: 'constructor' }, { radio: 'https://example.invalid/' },
        { radio: 'merry', mute: 'true' }, { radio: 'happy', volume: 0 }]) {
        assert.equal(cfgOf(page(h, widget, cfg)).opts.radio_url, '');
      }
      for (const radio of ['merry','happy']) assert.equal(cfgOf(page(h, widget, { radio })).opts.radio_url,
        'https://stream.halloweenradio.net/listen/' + radio + '_christmas_radio/mp3');
    }
  });
});
