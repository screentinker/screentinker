'use strict';

/*
 * TimeTinker widgets in a real browser (headless Chrome via puppeteer-core, the same helper the
 * player e2e tests use; skipped where no Chrome is installed).
 *
 * A small harness server renders the widget pages with lib/render.js and answers the screen's feed
 * requests from a real in-memory TimeTinker service, or with scripted failures. It covers review
 * findings F1 (revoked display access: 401/403/404/410 drop content at once, transient failures keep
 * it, stale responses cannot undo a denial, delayed fades cannot restore withdrawn content, one
 * revoked campaign of several) and F3 (the widget state machine, including "revealed with zero
 * entries" after "opening"), plus paging through more entries than one page and the screen clock
 * disagreeing with the server's.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { SKIP, launch, sleep } = require('./helpers/web-player-e2e');

const LIB = path.join(__dirname, '..', '..', 'plugins', 'timetinker', 'lib');
const ttdb = require(path.join(LIB, 'db'));
const { createService } = require(path.join(LIB, 'service'));
const { createScheduler } = require(path.join(LIB, 'scheduler'));
const render = require(path.join(LIB, 'render'));

const WS = 'ws-browser';
const T0 = Date.UTC(2031, 5, 1, 12, 0, 0);   // the server's clock is years away from the screen's
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let srv; let base; let browser;
const clock = { t: T0 };
let svc; let sched;
const scripted = new Map();   // display code -> { status, delayMs, hang, drop } or array of those (one per request)
const requests = [];

function resetWorld() {
  clock.t = T0;
  svc = createService({ db: ttdb.openMemory(), secret: crypto.randomBytes(32), now: () => clock.t });
  sched = createScheduler(svc, { monotonic: () => clock.t });
  scripted.clear();
  requests.length = 0;
}

function campaign({ entries = 0, revealed = false, name = 'Browser capsule', revealIn = 60 * 60 * 1000 } = {}) {
  const c = svc.createCampaign(WS, 'u', { template: 'cyphercon', name, base_url: base, reveal_at: clock.t + revealIn,
    settings: { per_participant: 100 } });
  svc.transitionCampaign(WS, 'u', c.id, 'collecting');
  const q = svc.listQuestions(WS, c.id)[0];
  for (let i = 0; i < entries; i++) {
    clock.t += 6000;
    svc.submit(svc.campaignById(c.id), crypto.randomBytes(24).toString('base64url'),
      { question_id: q.id, text: `${name} ENTRY-${String(i).padStart(3, '0')}`, visibility: 'public_anonymous', consent_public: true });
  }
  const ids = svc.listSubmissions(WS, c.id, { limit: 200 }, {}).items.map((x) => x.id);
  for (let i = 0; i < ids.length; i += 200) svc.moderate(WS, 'm', ids.slice(i, i + 200), 'approve');
  if (revealed) revealNow(c.id);
  return { id: c.id, code: svc.campaignCodes(WS, c.id).display_code };
}
function revealNow(id) {
  const c = svc.campaignRow(WS, id);
  if (c.status === 'collecting') svc.transitionCampaign(WS, 'u', id, 'scheduled');
  clock.t = Math.max(clock.t, svc.campaignRow(WS, id).reveal_at) + 1;
  sched.tick();
  assert.equal(svc.campaignRow(WS, id).status, 'revealed');
}

function handler(req, res) {
  const u = new URL(req.url, base);
  if (u.pathname.startsWith('/w/')) {
    const type = u.pathname.slice(3);
    const cfg = JSON.parse(u.searchParams.get('cfg') || '{}');
    const html = render.renderWidget(type, cfg, { escapeHtml: esc, workspaceId: WS, now: new Date(clock.t) }, svc,
      { pollMs: 200, timeoutMs: 700, intervalMs: Number(u.searchParams.get('iv')) || 150, pageSize: Number(u.searchParams.get('ps')) || 25 });
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(html);
  }
  if (u.pathname === '/api/plugin-kiosk/timetinker/display') {
    const code = u.searchParams.get('k');
    requests.push({ code, after: u.searchParams.get('after') });
    let s = scripted.get(code);
    if (Array.isArray(s)) s = s.length > 1 ? s.shift() : s[0];
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(body)); };
    const real = () => {
      const c = svc.campaignForCode(code, 'display');
      if (!c) return send(401, { error: 'Unauthorized' });
      try {
        send(200, svc.displayFeed(c, { kind: u.searchParams.get('kind') === 'then_now' ? 'then_now' : u.searchParams.get('kind') === 'leaderboard' ? 'leaderboard' : 'reveal', after: u.searchParams.get('after'), limit: u.searchParams.get('limit') }));
      } catch (e) { send(e.status || 500, { error: e.message }); }
    };
    if (s && s.hang) return;                       // never answers: the client's timeout fires
    if (s && s.drop) return req.socket.destroy();  // connection reset
    const go = () => (s && s.status ? send(s.status, { error: 'scripted', secret: 'INTERNAL-DETAIL-' + s.status }) : real());
    if (s && s.delayMs) return setTimeout(go, s.delayMs);
    return go();
  }
  res.writeHead(404); res.end();
}

async function open(type, cfg, { iv, ps, fade = false } = {}) {
  // Fast tests rotate faster than the 600 ms fade, so they run with reduced motion; one test keeps the fade.
  if (!fade) cfg = { reduced_motion: true, ...cfg };
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(`${base}/w/${type}?cfg=${encodeURIComponent(JSON.stringify(cfg))}${iv ? `&iv=${iv}` : ''}${ps ? `&ps=${ps}` : ''}`);
  return page;
}
const text = (page) => page.evaluate(() => document.getElementById('tt').innerText);
const stateOf = (page) => page.evaluate(() => (window.__tt ? window.__tt.state() : null));
async function until(fn, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(50); }
}

before(async () => {
  if (SKIP) return;
  srv = http.createServer(handler);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.close();
});

describe('F1: authoritative denial versus transient failure', { skip: SKIP }, () => {
  for (const status of [401, 403, 404, 410]) {
    test(`HTTP ${status} drops the entries at once and they never come back`, async () => {
      resetWorld();
      const c = campaign({ entries: 4, revealed: true });
      const page = await open('timetinker-reveal', { display_code: c.code });
      assert.ok(await until(async () => /ENTRY-/.test(await text(page))), 'rotating entries');
      scripted.set(c.code, { status });
      assert.ok(await until(async () => !/ENTRY-/.test(await text(page))), 'withdrawn from the screen');
      assert.equal(await stateOf(page), 'revoked');
      for (let i = 0; i < 12; i++) {   // well past the 600 ms fade and several rotation ticks
        await sleep(100);
        const t = await text(page);
        assert.ok(!/ENTRY-/.test(t), 'no delayed callback restores it');
        assert.ok(!/INTERNAL-DETAIL|scripted|\b\d{3}\b/.test(t), 'no internal error on a public screen');
      }
      assert.match(await text(page), /not available/);
      // The server lets it back in: the screen recovers on its own.
      scripted.delete(c.code);
      assert.ok(await until(async () => /ENTRY-/.test(await text(page)), 8000), 'recovers when access is restored');
      await page.close();
    });
  }

  for (const [label, s] of [['HTTP 500', { status: 500 }], ['HTTP 503', { status: 503 }], ['HTTP 429', { status: 429 }],
    ['connection reset', { drop: true }], ['timeout', { hang: true }]]) {
    test(`${label} keeps showing what it had, marked offline`, async () => {
      resetWorld();
      const c = campaign({ entries: 3, revealed: true });
      const page = await open('timetinker-reveal', { display_code: c.code });
      assert.ok(await until(async () => /ENTRY-/.test(await text(page))));
      scripted.set(c.code, s);
      assert.ok(await until(async () => /Offline/.test(await text(page)), 6000), 'footer says offline');
      for (let i = 0; i < 8; i++) { await sleep(150); assert.match(await text(page), /ENTRY-/, 'cached entries keep playing'); }
      assert.equal(await stateOf(page), 'rot:entries');
      scripted.delete(c.code);
      assert.ok(await until(async () => !/Offline/.test(await text(page)), 6000), 'back online');
      await page.close();
    });
  }

  test('a denial during a fade: the delayed swap cannot put the card back', async () => {
    resetWorld();
    const c = campaign({ entries: 3, revealed: true });
    const page = await open('timetinker-reveal', { display_code: c.code }, { iv: 900, fade: true });
    assert.ok(await until(async () => /ENTRY-/.test(await text(page))));
    // Wait until a fade has started (the old card gets the "out" class), then deny at once.
    assert.ok(await until(() => page.evaluate(() => !!document.querySelector('#main .card.out')), 4000));
    scripted.set(c.code, { status: 403 });
    assert.ok(await until(async () => (await stateOf(page)) === 'revoked'));
    for (let i = 0; i < 15; i++) { await sleep(100); assert.ok(!/ENTRY-/.test(await text(page)), 'no card restored by the pending fade'); }
    await page.close();
  });

  test('rotated display code (real service answer) withdraws the content', async () => {
    resetWorld();
    const c = campaign({ entries: 2, revealed: true });
    const page = await open('timetinker-reveal', { display_code: c.code });
    assert.ok(await until(async () => /ENTRY-/.test(await text(page))));
    svc.rotateCodes(WS, 'admin', c.id);
    assert.ok(await until(async () => (await stateOf(page)) === 'revoked'));
    assert.ok(!/ENTRY-/.test(await text(page)));
    await page.close();
  });

  test('deleted campaign withdraws the content', async () => {
    resetWorld();
    const c = campaign({ entries: 2, revealed: true });
    const page = await open('timetinker-reveal', { display_code: c.code });
    assert.ok(await until(async () => /ENTRY-/.test(await text(page))));
    svc.deleteCampaign(WS, 'admin', c.id);
    assert.ok(await until(async () => (await stateOf(page)) === 'revoked'));
    assert.ok(!/ENTRY-/.test(await text(page)));
    await page.close();
  });

  test('a slow, older OK answer cannot undo a newer denial', async () => {
    resetWorld();
    const c = campaign({ entries: 2, revealed: true });
    const page = await open('timetinker-reveal', { display_code: c.code });
    assert.ok(await until(async () => /ENTRY-/.test(await text(page))));
    // Next request: a real OK that arrives 1.5 s late. The ones after it: 403 at once.
    scripted.set(c.code, [{ delayMs: 1500 }, { status: 403 }]);
    assert.ok(await until(async () => (await stateOf(page)) === 'revoked'));
    await sleep(1800);   // the late OK has now arrived
    assert.equal(await stateOf(page), 'revoked');
    assert.ok(!/ENTRY-/.test(await text(page)));
    await page.close();
  });

  test('memories: one revoked campaign drops only its own entries', async () => {
    resetWorld();
    const a = campaign({ entries: 2, revealed: true, name: 'ALPHA' });
    const b = campaign({ entries: 2, revealed: true, name: 'BRAVO' });
    const page = await open('timetinker-memories', { display_code: a.code, more_codes: b.code }, { iv: 120 });
    assert.ok(await until(async () => /ALPHA ENTRY-/.test(await text(page))));
    assert.ok(await until(async () => /BRAVO ENTRY-/.test(await text(page))));
    scripted.set(b.code, { status: 403 });
    await sleep(700);
    for (let i = 0; i < 20; i++) {
      await sleep(80);
      const t = await text(page);
      assert.ok(!/BRAVO ENTRY-/.test(t), 'revoked campaign gone');
    }
    assert.ok(await until(async () => /ALPHA ENTRY-/.test(await text(page))), 'the other campaign keeps playing');
    await page.close();
  });

  test('a participation screen hides its QR code when its code is revoked', async () => {
    resetWorld();
    const c = campaign({ revealIn: 3600 * 1000 });
    svc.transitionCampaign(WS, 'u', c.id, 'collecting');
    const page = await open('timetinker-participate', { display_code: c.code });
    assert.ok(await until(() => page.evaluate(() => { const q = document.getElementById('qr'); return q && q.style.display !== 'none'; })));
    scripted.set(c.code, { status: 401 });
    assert.ok(await until(() => page.evaluate(() => document.getElementById('qr').style.display === 'none')));
    assert.match(await text(page), /not available/);
    await page.close();
  });
});

describe('F3: the widget state machine', { skip: SKIP }, () => {
  test('sealed -> opening -> revealed with ZERO entries -> entries -> all hidden -> archived', async () => {
    resetWorld();
    const c = campaign({ entries: 0, revealIn: 5000 });
    svc.transitionCampaign(WS, 'u', c.id, 'scheduled');
    const page = await open('timetinker-reveal', { display_code: c.code });
    assert.ok(await until(async () => (await stateOf(page)) === 'rot:sealed'));
    assert.match(await text(page), /Sealed until the reveal/i);
    clock.t += 6000;   // the reveal time passes on the server; the scheduler has not run yet
    assert.ok(await until(async () => (await stateOf(page)) === 'rot:opening'));
    assert.match(await text(page), /Opening now/);
    sched.tick();      // revealed, with nothing eligible
    assert.ok(await until(async () => (await stateOf(page)) === 'rot:empty'), 'not stuck on Opening now');
    assert.match(await text(page), /Nothing to show yet/);
    // An entry approved after the reveal (imported, say) appears.
    const sid = crypto.randomUUID();
    svc.db.prepare(`INSERT INTO submissions (id, campaign_id, workspace_id, question_text, kind, text, visibility, consent_public, moderation, receipt_hash, dedupe_hash, created_at)
      VALUES (?, ?, ?, 'q', 'message', 'LATE ENTRY-1', 'public_anonymous', 1, 'approved', ?, 'x', ?)`).run(sid, c.id, WS, crypto.randomBytes(32).toString('hex'), clock.t);
    assert.ok(await until(async () => /LATE ENTRY-1/.test(await text(page))));
    svc.moderate(WS, 'm', [sid], 'hide');
    assert.ok(await until(async () => (await stateOf(page)) === 'rot:empty'));
    assert.ok(!/LATE ENTRY-1/.test(await text(page)), 'hidden entry leaves the screen');
    svc.moderate(WS, 'm', [sid], 'restore');
    svc.transitionCampaign(WS, 'u', c.id, 'archived');
    assert.ok(await until(async () => /LATE ENTRY-1/.test(await text(page))), 'archived campaigns still show their released entries');
    await page.close();
  });

  test('countdown: counting -> opening -> revealed, on the SERVER clock', async () => {
    resetWorld();
    const c = campaign({ revealIn: 3 * 24 * 3600 * 1000 });
    svc.transitionCampaign(WS, 'u', c.id, 'scheduled');
    const page = await open('timetinker-countdown', { display_code: c.code });
    assert.ok(await until(async () => /\b3\b[\s\S]*days|\b2\b[\s\S]*days/i.test(await text(page))), 'days counted from the server clock, not the screen clock');
    clock.t += 3 * 24 * 3600 * 1000 + 1000;
    assert.ok(await until(async () => (await stateOf(page)) === 'cd:opening'));
    sched.tick();
    assert.ok(await until(async () => (await stateOf(page)) === 'cd:revealed'));
    assert.match(await text(page), /Revealed!/);
    await page.close();
  });

  test('offline without cached content says so; offline with cached content keeps it', async () => {
    resetWorld();
    const c = campaign({ entries: 2, revealed: true });
    scripted.set(c.code, { status: 503 });
    const page = await open('timetinker-reveal', { display_code: c.code });
    assert.ok(await until(async () => (await stateOf(page)) === 'rot:offline'));
    assert.match(await text(page), /Waiting for the server/);
    scripted.delete(c.code);
    assert.ok(await until(async () => /ENTRY-/.test(await text(page))));
    await page.close();
  });

  test('not configured, or another workspace\'s code: a neutral page, no campaign data', async () => {
    resetWorld();
    const c = campaign({ entries: 1, revealed: true, name: 'SECRET-CAMPAIGN-NAME' });
    const page = await open('timetinker-reveal', {});
    assert.match(await text(page), /paste a display code/);
    const html = render.renderWidget('timetinker-reveal', { display_code: c.code }, { escapeHtml: esc, workspaceId: 'someone-else' }, svc);
    assert.ok(!html.includes('SECRET-CAMPAIGN-NAME'));
    await page.close();
  });

  test('participation: before opening, open, closed', async () => {
    resetWorld();
    const c = svc.createCampaign(WS, 'u', { template: 'blank', base_url: base, opens_at: clock.t + 2000, closes_at: clock.t + 4000, reveal_at: clock.t + 9000 });
    svc.transitionCampaign(WS, 'u', c.id, 'collecting');
    const code = svc.campaignCodes(WS, c.id).display_code;
    const page = await open('timetinker-participate', { display_code: code });
    assert.ok(await until(async () => /Opens soon/.test(await text(page))));
    clock.t += 2500;
    assert.ok(await until(async () => !/Opens soon|closed/.test(await text(page))));
    clock.t += 2000; sched.tick();
    assert.ok(await until(async () => /Submissions are closed/.test(await text(page))));
    assert.equal(await page.evaluate(() => document.getElementById('qr').style.display), 'none');
    await page.close();
  });
});

describe('paging on the screen', { skip: SKIP }, () => {
  test('60 entries in pages of 25: every one is shown in a cycle, with bounded fetches', async () => {
    resetWorld();
    const c = campaign({ entries: 60, revealed: true });
    const page = await open('timetinker-reveal', { display_code: c.code }, { iv: 60, ps: 25 });
    const seen = new Set();
    const end = Date.now() + 20000;
    while (seen.size < 60 && Date.now() < end) {
      const m = /ENTRY-(\d{3})/.exec(await text(page));
      if (m) seen.add(m[1]);
      await sleep(20);
    }
    assert.equal(seen.size, 60, `saw ${seen.size} of 60`);
    assert.ok(requests.some((r) => r.after), 'later pages were fetched by cursor');
    await page.close();
  });
});

describe('layout under hard content', { skip: SKIP }, () => {
  for (const vp of [{ width: 1920, height: 1080 }, { width: 1080, height: 1920 }, { width: 3840, height: 2160 }, { width: 800, height: 480 }]) {
    test(`a 4,000-character message, Japanese, emoji and a 40-character handle fit at ${vp.width}x${vp.height}`, async () => {
      resetWorld();
      const c = svc.createCampaign(WS, 'u', { template: 'blank', base_url: base, reveal_at: clock.t + 3600000, settings: { max_chars: 4000 } });
      svc.transitionCampaign(WS, 'u', c.id, 'collecting');
      const q = svc.listQuestions(WS, c.id)[0];
      const long = ('Remember to rotate every key, patch every box and call home more often. ').repeat(60).slice(0, 4000);
      svc.submit(svc.campaignById(c.id), crypto.randomBytes(24).toString('base64url'), { question_id: q.id, text: long, visibility: 'public_attributed', consent_public: true, display_name: 'averyveryverylonghandlewithoutanyspaces4' });
      svc.moderate(WS, 'm', svc.listSubmissions(WS, c.id, {}, {}).items.map((x) => x.id), 'approve');
      revealNow(c.id);
      const code = svc.campaignCodes(WS, c.id).display_code;
      const page = await browser.newPage();
      await page.setViewport(vp);
      await page.goto(`${base}/w/timetinker-reveal?cfg=${encodeURIComponent(JSON.stringify({ display_code: code, reduced_motion: true }))}`);
      assert.ok(await until(async () => /Remember to rotate/.test(await text(page))));
      await sleep(300);
      const m = await page.evaluate(() => {
        const t = document.querySelector('#main .txt');
        return { overflowY: t.scrollHeight - t.clientHeight, font: parseFloat(getComputedStyle(t).fontSize), wide: document.documentElement.scrollWidth - window.innerWidth };
      });
      assert.ok(m.wide <= 1, `no horizontal overflow (${m.wide}px)`);
      assert.ok(m.overflowY <= 2 || m.font <= 8.5, `text fits (overflow ${m.overflowY}px at ${m.font}px)`);
      assert.ok(m.font >= 8, 'never below a readable floor');
      await page.close();
    });
  }
});

