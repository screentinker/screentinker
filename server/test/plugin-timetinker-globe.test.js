'use strict';

/*
 * TimeTinker's Christmas snow globe (lib/letter.css, lib/globe.jpg, lib/render.js).
 *
 * Without a browser: only festive (Christmas) campaigns get it, it can be switched off, other
 * themes are untouched, widget colors still win, reduced motion drops the dust, damaged artwork
 * leaves the campaign's own colors, and the page still carries no entry text.
 * In Chrome (skipped where none is installed): every widget kind draws over the globe at signage
 * sizes without overflowing, entries reveal and rotate, and the QR code on the "scan to take part"
 * widget still decodes (zbarimg, when installed) from a screenshot at each size.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { SKIP, launch, sleep } = require('./helpers/web-player-e2e');

const LIB = path.join(__dirname, '..', '..', 'plugins', 'timetinker', 'lib');
const ttdb = require(path.join(LIB, 'db'));
const { createService } = require(path.join(LIB, 'service'));
const { createScheduler } = require(path.join(LIB, 'scheduler'));
const RENDER_PATH = path.join(LIB, 'render.js');
const render = require(RENDER_PATH);

const WS = 'ws-globe';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const T0 = Date.UTC(2026, 11, 20, 18, 0, 0);
const clock = { t: T0 };
let svc, sched, base = 'http://127.0.0.1:9';

function world() {
  clock.t = T0;
  svc = createService({ db: ttdb.openMemory(), secret: crypto.randomBytes(32), now: () => clock.t });
  sched = createScheduler(svc, { monotonic: () => clock.t });
}
function campaign(template, { entries = 0, revealed = false } = {}) {
  const c = svc.createCampaign(WS, 'u', { template, name: `Globe ${template}`, base_url: base, reveal_at: clock.t + 3600000, settings: { per_participant: 100 } });
  svc.transitionCampaign(WS, 'u', c.id, 'collecting');
  const q = svc.listQuestions(WS, c.id)[0];
  for (let i = 0; i < entries; i++) {
    clock.t += 6000;
    svc.submit(svc.campaignById(c.id), crypto.randomBytes(24).toString('base64url'),
      { question_id: q.id, text: `SECRET-ENTRY-${i} ${'a long message about Christmas morning and the snow '.repeat(i === 0 ? 5 : 1)}`, visibility: 'public_anonymous', consent_public: true });
  }
  const ids = svc.listSubmissions(WS, c.id, { limit: 200 }, {}).items.map((x) => x.id);
  if (ids.length) svc.moderate(WS, 'm', ids, 'approve');
  if (revealed) {
    svc.transitionCampaign(WS, 'u', c.id, 'scheduled');
    clock.t = svc.campaignRow(WS, c.id).reveal_at + 1;
    sched.tick();
  }
  return { id: c.id, code: svc.campaignCodes(WS, c.id).display_code };
}
const widget = (type, cfg, r = render) => r.renderWidget(type, cfg, { escapeHtml: esc, workspaceId: WS, now: new Date(clock.t) }, svc, { pollMs: 200, timeoutMs: 700, intervalMs: 400 });
const hasGlobe = (html) => /url\(data:image\/jpeg;base64,\/9j\//.test(html);
const dust = (html) => (html.match(/class="dust"/g) || []).length;
const TYPES = ['timetinker-countdown', 'timetinker-participate', 'timetinker-reveal', 'timetinker-then-now', 'timetinker-leaderboard', 'timetinker-memories'];

describe('snow globe: which pages carry it', () => {
  test('festive (Christmas) campaigns get the globe on every widget kind; it can be switched off', () => {
    world();
    const c = campaign('christmas');
    for (const t of TYPES) {
      const html = widget(t, { display_code: c.code });
      assert.ok(hasGlobe(html), t);
      assert.equal(dust(html), 26, t);
      for (const off of [false, 'false']) {
        const plain = widget(t, { display_code: c.code, globe: off });
        assert.equal(hasGlobe(plain), false, `${t} off`);
        assert.equal(dust(plain), 0);
      }
    }
  });

  test('every other theme is exactly as before: no globe, no letter styling', () => {
    world();
    for (const tpl of ['blank', 'cyphercon', 'new_years_eve', 'graduation', 'corporate', 'anniversary', 'family']) {
      let c;
      try { c = campaign(tpl); } catch { continue; }   // a template id this build does not have
      const html = widget('timetinker-countdown', { display_code: c.code });
      assert.equal(hasGlobe(html), false, tpl);
      assert.equal(/\.festive \.title/.test(html), false, tpl);
      assert.equal(dust(html), 0, tpl);
    }
  });

  test('warm ivory and gold over the globe, but a widget\'s own colors still win', () => {
    world();
    const c = campaign('christmas');
    const html = widget('timetinker-countdown', { display_code: c.code });
    assert.match(html, /#ffd28b/);
    const own = widget('timetinker-countdown', { display_code: c.code, accent: '#123456', text_color: '#abcdef' });
    assert.match(own, /#123456/);
    assert.match(own, /#abcdef/);
    assert.equal(/#ffd28b/.test(own), false);
  });

  test('reduced motion: no drifting dust and no unseal animation', () => {
    world();
    const c = campaign('christmas');
    const html = widget('timetinker-reveal', { display_code: c.code, reduced_motion: true });
    assert.ok(hasGlobe(html));
    assert.equal(dust(html), 0);
    assert.match(html, /\.festive \.card:not\(\.state\)\{animation:none\}/);
    assert.match(html, /prefers-reduced-motion: reduce/, 'the device setting is honoured too');
  });

  test('the page carries no entry text and stays under half a megabyte', () => {
    world();
    const c = campaign('christmas', { entries: 3, revealed: true });
    for (const t of TYPES) {
      const html = widget(t, { display_code: c.code });
      assert.equal(/SECRET-ENTRY/.test(html), false, t);
      assert.ok(html.length < 512 * 1024, `${t}: ${html.length}`);
    }
  });

  test('the globe option sits after the display code on every widget', () => {
    for (const w of render.WIDGETS) {
      const names = w.fields.map((f) => f.name);
      assert.equal(names[0], 'display_code', w.type);
      assert.equal(names[1], 'globe', w.type);
      assert.equal(w.fields[1].default, true);
    }
  });

  test('missing or damaged artwork leaves the campaign colors, not a broken widget', () => {
    const real = fs.readFileSync;
    const warn = console.warn;
    for (const bad of ['missing', 'not-jpeg']) {
      delete require.cache[RENDER_PATH];
      fs.readFileSync = function (p, ...rest) {
        if (/[\\/]globe\.jpg$/.test(String(p))) {
          if (bad === 'missing') { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
          return Buffer.from('</style><script>alert(1)</script>');
        }
        return real.call(fs, p, ...rest);
      };
      console.warn = () => {};
      try {
        const r = require(RENDER_PATH);
        world();
        const c = campaign('christmas');
        const html = widget('timetinker-countdown', { display_code: c.code }, r);
        assert.equal(hasGlobe(html), false, bad);
        assert.equal(dust(html), 0, bad);
        assert.equal(html.includes('alert(1)'), false, bad);
        assert.match(html, /#e23b3b/, `${bad}: the campaign's own accent`);
      } finally {
        fs.readFileSync = real;
        console.warn = warn;
        delete require.cache[RENDER_PATH];
      }
    }
    require(RENDER_PATH);
  });
});

/* ------------------------------------------------------------------ in a browser */

let zbar = null;
try { execFileSync('zbarimg', ['--version'], { stdio: 'ignore' }); zbar = 'zbarimg'; } catch { zbar = null; }

let srv, browser;
function handler(req, res) {
  const u = new URL(req.url, base);
  if (u.pathname.startsWith('/w/')) {
    const html = widget(u.pathname.slice(3), JSON.parse(u.searchParams.get('cfg') || '{}'));
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(html);
  }
  if (u.pathname === '/api/plugin-kiosk/timetinker/display') {
    const c = svc.campaignForCode(u.searchParams.get('k'), 'display');
    res.writeHead(c ? 200 : 401, { 'Content-Type': 'application/json' });
    const kind = u.searchParams.get('kind');
    return res.end(JSON.stringify(c ? svc.displayFeed(c, { kind: kind === 'then_now' ? 'then_now' : kind === 'leaderboard' ? 'leaderboard' : 'reveal', after: u.searchParams.get('after'), limit: u.searchParams.get('limit') }) : { error: 'Unauthorized' }));
  }
  res.writeHead(404); res.end();
}

const SIZES = [[800, 480], [1280, 720], [1920, 1080], [3840, 2160], [1080, 1920], [3440, 1440], [480, 270]];

describe('snow globe in a browser', { skip: SKIP }, () => {
  before(async () => {
    srv = http.createServer(handler);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.address().port}`;
    browser = await launch();
  });
  after(async () => { if (browser) await browser.close(); if (srv) srv.close(); });

  async function open(type, cfg, w, h) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewport({ width: w, height: h });
    await page.goto(`${base}/w/${type}?cfg=${encodeURIComponent(JSON.stringify(cfg))}`, { waitUntil: 'load' });
    page.errors = errors;
    return page;
  }

  test('revealed entries rotate over the globe at every size, inside the screen, without errors', async () => {
    world();
    const c = campaign('christmas', { entries: 4, revealed: true });
    for (const [w, h] of SIZES) {
      const page = await open('timetinker-reveal', { display_code: c.code }, w, h);
      let txt = '';
      for (let i = 0; i < 80 && !/SECRET-ENTRY/.test(txt); i++) { await sleep(50); txt = await page.evaluate(() => document.getElementById('tt').innerText); }
      assert.match(txt, /SECRET-ENTRY/, `${w}x${h}`);
      const box = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('#tt .title, #tt .txt, #tt .by')) {
          const r = el.getBoundingClientRect();
          if (r.width && (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.top < -1)) out.push(el.className + ' ' + JSON.stringify([r.left, r.top, r.right, r.bottom]));
        }
        const bg = getComputedStyle(document.body).backgroundImage;
        return { out, globe: /^url\("?data:image\/jpeg/.test(bg) };
      });
      assert.deepEqual(box.out, [], `${w}x${h}: text inside the screen`);
      assert.ok(box.globe, `${w}x${h}: the globe is the background`);
      assert.deepEqual(page.errors, [], `${w}x${h}`);
      await page.close();
    }
  });

  test('countdown, then and now, leaderboard and memories render over the globe with real dates', async () => {
    world();
    const open1 = campaign('christmas');
    const done = campaign('christmas', { entries: 2, revealed: true });
    for (const [type, code] of [['timetinker-countdown', open1.code], ['timetinker-then-now', done.code], ['timetinker-leaderboard', done.code], ['timetinker-memories', done.code]]) {
      for (const [w, h] of [[1920, 1080], [1080, 1920], [800, 480]]) {
        const page = await open(type, { display_code: code }, w, h);
        await sleep(700);
        const txt = await page.evaluate(() => document.getElementById('tt').innerText);
        assert.equal(/NaN|undefined|Invalid Date/.test(txt), false, `${type} ${w}x${h}: ${txt.slice(0, 120)}`);
        assert.deepEqual(page.errors, [], `${type} ${w}x${h}`);
        await page.close();
      }
    }
  });

  test('scan to take part counts "1 message", "2 messages"', async () => {
    world();
    const c = campaign('christmas');
    const q = svc.listQuestions(WS, c.id)[0];
    const add = () => svc.submit(svc.campaignById(c.id), crypto.randomBytes(24).toString('base64url'), { question_id: q.id, text: 'counted', visibility: 'private' });
    const count = async () => {
      const page = await open('timetinker-participate', { display_code: c.code }, 1280, 720);
      let t = '';
      for (let i = 0; i < 60 && !/sealed so far/.test(t); i++) { await sleep(50); t = await page.evaluate(() => document.getElementById('tt').innerText); }
      await page.close();
      return (/(\d+ messages? sealed so far)/.exec(t) || [])[1];
    };
    add();
    assert.equal(await count(), '1 message sealed so far');
    add();
    assert.equal(await count(), '2 messages sealed so far');
  });

  test('scan to take part: the QR code decodes from a screenshot at every size', { skip: !zbar && 'zbarimg is not installed' }, async () => {
    world();
    const c = campaign('christmas');
    const want = svc.campaignCodes(WS, c.id).submit_url;
    assert.ok(want, 'the campaign has a submit address');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-globe-qr-'));
    for (const [w, h] of SIZES) {
      const page = await open('timetinker-participate', { display_code: c.code }, w, h);
      // Settled, not a fixed delay: under load the page can still be painting at 400 ms. The QR and
      // its text are in place and nothing but the drifting dust is still animating.
      await page.waitForFunction(() => !!document.querySelector('#qr svg') && document.getAnimations().every((a) => a.playState !== 'running' || (a.effect && a.effect.target && a.effect.target.classList.contains('dust'))), { polling: 100, timeout: 8000 });
      await sleep(150);
      const file = path.join(dir, `qr-${w}x${h}.png`);
      await page.screenshot({ path: file });
      const px = await page.evaluate(() => { const q = document.getElementById('qr'); const r = q && q.getBoundingClientRect(); return r ? Math.round(Math.min(r.width, r.height)) : 0; });
      await page.close();
      let out = '';
      try { out = execFileSync(zbar, ['-q', '--raw', file], { encoding: 'utf8' }).trim(); } catch { out = ''; }
      assert.equal(out, want, `${w}x${h}: decodes (QR ${px} px)`);
    }
  });

  /*
   * Whether a code smaller than two pixels per module can be read depends on the address in it, so the test
   * above, with its random code, failed about one run in five. These thirteen addresses could never be read at
   * 480x270 before the box got a minimum size (qr.minBox); one screenshot each, no retry.
   */
  test('scan to take part: at 480x270 the addresses that could not be read decode, and the box stays on screen', { skip: !zbar && 'zbarimg is not installed' }, async () => {
    world();
    const c = campaign('christmas');
    const real = svc.campaignCodes.bind(svc);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-globe-qr-small-'));
    const address = (i) => `http://127.0.0.1:${40000 + i}/plugins/timetinker/submit.html#c=tts_${crypto.createHash('md5').update('a' + i).digest('hex')}_${crypto.createHash('sha256').update('b' + i).digest('base64url').slice(0, 32)}`;
    const missed = [];
    for (const i of [2, 5, 10, 12, 20, 31, 37, 40, 43, 48, 50, 56, 59]) {
      svc.campaignCodes = (...a) => ({ ...real(...a), submit_url: address(i) });
      const page = await open('timetinker-participate', { display_code: c.code }, 480, 270);
      await page.waitForFunction(() => /sealed|open|Scan/i.test(document.getElementById('tt').innerText) && !!document.querySelector('#qr svg'), { timeout: 8000 });
      await sleep(150);
      const file = path.join(dir, `${i}.png`);
      await page.screenshot({ path: file });
      const box = await page.evaluate(() => {
        const q = document.getElementById('qr').getBoundingClientRect(), v = document.querySelector('#qr svg');
        return { left: q.left, top: q.top, right: q.right, bottom: q.bottom, module: v.getBoundingClientRect().width / Number(v.getAttribute('viewBox').split(' ')[2]) };
      });
      await page.close();
      assert.ok(box.left >= 0 && box.top >= 0 && box.right <= 480 && box.bottom <= 270, `inside the screen: ${JSON.stringify(box)}`);
      let out = '';
      try { out = execFileSync(zbar, ['-q', '--raw', file], { encoding: 'utf8' }).trim(); } catch { out = ''; }
      if (out !== address(i)) missed.push(`${i} (${box.module.toFixed(2)} px a module)`);
    }
    assert.deepEqual(missed, [], 'every address decodes');
  });
});
