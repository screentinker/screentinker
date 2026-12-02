'use strict';

/*
 * #939, Tizen: a slide's page, fonts and media held on the panel (tizen/js/slide-cache.js).
 *
 * The decisions (what is held, the key, prune, when a held page is used and how it is made
 * self-sufficient for a sandboxed srcdoc frame) run here against a fake backend; the Tizen adapter
 * is platform calls only. The player wiring is driven through the REAL tizen/js/player.js in a vm.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TIZEN = path.join(__dirname, '..', '..', 'tizen', 'js');
const SlideCache = require(path.join(TIZEN, 'slide-cache.js'));

const BASE = 'http://server:3001';
const FONT_BYTES = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0xff, 0x80, 0x7f]);   // wOF2 + high bytes

const slide = (over = {}) => Object.assign({
  widget_id: 'w1', widget_type: 'slide', widget_rev: 7, duration_sec: 10,
  widget_media: [
    { content_id: 'c-photo', filepath: 'p1.jpg', content_rev: 11, mime_type: 'image/jpeg' },
    { content_id: 'c-clip', filepath: 'v1.mp4', content_rev: 12, mime_type: 'video/mp4' },
    { content_id: 'c-remote', filepath: null, content_rev: 0, mime_type: 'image/png', remote_url: 'https://x/y.png' },
  ],
}, over);

const PAGE = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>'
  + "@font-face{font-family:'Inter';src:url(/fonts/inter.woff2) format('woff2')}"
  + "@font-face{font-family:'Mine';src:url(/fonts/u/abc.ttf) format('truetype')}</style></head><body>"
  + '<video class="bg" data-st-cid="c-clip" autoplay muted loop playsinline src="/uploads/content/v1.mp4" poster="/uploads/content/p1.jpg"></video>'
  + '<div class="e"><img class="fit" data-st-cid="c-photo" src="/uploads/content/p1.jpg" alt=""></div>'
  + '<div class="bg" data-st-cid="c-other" style="background-image:url(/uploads/content/o.jpg)"></div>'
  + '<script>var x = 1;</script></body></html>';

function fakeServer() {
  const s = { up: true, requests: [], pages: {}, fonts: {}, pageStatus: 200, pageType: 'text/html; charset=utf-8' };
  s.httpGet = (url, binary) => {
    s.requests.push(url);
    if (!s.up) return Promise.resolve(null);
    const u = new URL(url);
    if (u.pathname.startsWith('/api/widgets/')) {
      return Promise.resolve({ status: s.pageStatus, text: s.pages[u.pathname + '?' + u.searchParams.get('rev') + (u.searchParams.get('transparent') ? 't' : '')] || PAGE, type: s.pageType });
    }
    if (u.pathname.startsWith('/fonts/')) {
      assert.equal(binary, true, 'fonts are fetched as binary');
      // x-user-defined: bytes 0x80-0xff arrive as U+F780-U+F7FF; the adapter masks them.
      const text = Array.from(FONT_BYTES, (b) => String.fromCharCode(b >= 0x80 ? 0xf700 + b : b)).join('');
      return Promise.resolve({ status: 200, text, type: u.pathname.endsWith('.ttf') ? '' : 'font/woff2' });
    }
    return Promise.resolve({ status: 404, text: 'Not found', type: 'text/plain' });
  };
  return s;
}

function fakeBackend(server, opts = {}) {
  const b = {
    files: new Map(), index: null, removed: [],
    loadIndex: () => (b.index ? JSON.parse(JSON.stringify(b.index)) : null),
    saveIndex: (i) => { b.index = JSON.parse(JSON.stringify(i)); },
    readText: (n) => (b.files.has(n) ? b.files.get(n) : null),
    writeText: (n, t) => { if (opts.full) return false; b.files.set(n, t); return true; },
    remove: (n) => { b.removed.push(n); b.files.delete(n); },
    list: (cb) => cb([...b.files.keys(), 'orphan.html']),
    canReadBlob: () => opts.blobs !== false,
    reads: [],
    readBlob: (p, mime) => { b.reads.push(p); return { blob: p, type: mime }; },
    httpGet: server.httpGet,
  };
  return b;
}

function fakeMedia(held) {
  return {
    localInfo(cid, rev) {
      const h = held[cid];
      return h && String(h.rev) === String(rev) ? { path: 'wgt-private/st-media/' + cid, uri: 'file:///m/' + cid, size: h.size || 1000 } : null;
    },
  };
}

// ------------------------------------------------------------------ the pure rules

test('what is held: slides and widget_offline pages, never a playlist file or another widget', () => {
  assert.equal(SlideCache.holdsPage(slide()), true);
  assert.equal(SlideCache.holdsPage({ widget_id: 'w2', widget_media: [] }), true, 'the slide-only list marks a slide');
  assert.equal(SlideCache.holdsPage({ widget_id: 'w3', widget_type: 'template', widget_offline: true }), true);
  assert.equal(SlideCache.holdsPage({ widget_id: 'w4', widget_type: 'rss' }), false, 'a page that fetches for itself');
  assert.equal(SlideCache.holdsPage({ widget_id: 'w5', widget_type: 'template' }), false);
  assert.equal(SlideCache.holdsPage({ content_id: 'c', widget_id: 'w6', widget_type: 'slide' }), false, 'not a widget item');
  assert.equal(SlideCache.holdsPage({ widget_id: '../etc', widget_type: 'slide' }), false, 'unsafe id');
});

test('the key carries widget, rev and transparency (#986); the URL is the one the player loads', () => {
  assert.equal(SlideCache.keyOf(slide()), 'w1_7_0');
  assert.equal(SlideCache.keyOf(slide({ transparent_bg: true })), 'w1_7_1');
  assert.equal(SlideCache.keyOf(slide({ widget_rev: 8 })), 'w1_8_0');
  assert.equal(SlideCache.renderUrl(BASE + '/', 'dev 1', slide({ transparent_bg: true })),
    BASE + '/api/widgets/w1/render?device=dev%201&rev=7&transparent=1');
  assert.equal(SlideCache.renderUrl(BASE, '', slide()), BASE + '/api/widgets/w1/render?d=&rev=7');
});

test('fontPaths: every /fonts/ url once, built-in and uploaded, nothing climbing out', () => {
  assert.deepEqual(SlideCache.fontPaths(PAGE), ['/fonts/inter.woff2', '/fonts/u/abc.ttf']);
  assert.deepEqual(SlideCache.fontPaths("url('/fonts/a.woff2') url(\"/fonts/a.woff2\") url(/fonts/../x)"), ['/fonts/a.woff2']);
});

test('withMedia: a slide\'s held-able media joins the media sweep once; remote and non-slides do not', () => {
  const items = [
    { content_id: 'c-photo', content_rev: 11, mime_type: 'image/jpeg' },        // also a playlist item
    slide(),
    { widget_id: 'w9', widget_type: 'rss', widget_media: undefined },
    slide({ widget_id: 'w2' }),                                                  // same media again
  ];
  const out = SlideCache.withMedia(items);
  assert.equal(out.length, items.length + 1, 'only the clip is new');
  const clip = out[out.length - 1];
  assert.deepEqual([clip.content_id, clip.content_rev, clip.mime_type], ['c-clip', 12, 'video/mp4']);
  assert.ok(!out.some((i) => i.content_id === 'c-remote'), 'remote media is the page\'s own business');
  assert.notEqual(out, items, 'the caller\'s list is not mutated');
  assert.equal(items.length, 4);
});

// ------------------------------------------------------------------ compose

test('compose: base for what is not held, fonts inlined, held media handed over, #st-end set', () => {
  const html = SlideCache.compose(PAGE, {
    base: BASE + '/',
    fonts: { '/fonts/inter.woff2': 'data:font/woff2;base64,AAAA', '/fonts/u/abc.ttf': 'data:font/ttf;base64,BBBB' },
    strip: { 'c-clip': true, 'c-photo': true },
    end: 1767225600000,
  });
  assert.match(html, /<head><base href="http:\/\/server:3001\/"><script>try\{location\.hash="st-end=1767225600000"\}catch\(e\)\{\}<\/script><meta/);
  assert.ok(!/url\(\/fonts\//.test(html), 'no font left on the network');
  assert.match(html, /src:url\(data:font\/woff2;base64,AAAA\) format\('woff2'\)/);
  assert.match(html, /data-st-cid="c-clip" autoplay muted loop playsinline src="about:blank" poster="\/uploads\/content\/p1.jpg"/,
    'the held clip is asked for; its poster (another reference) keeps its server URL via <base>');
  assert.match(html, /data-st-cid="c-photo" src="about:blank"/);
  assert.match(html, /data-st-cid="c-other" style="background-image:url\(\/uploads\/content\/o.jpg\)"/, 'not held: untouched');
  // The safety net: never worse than the network.
  const m = /var R=(\{[^}]*\});/.exec(html);
  assert.ok(m, 'restore script present');
  assert.deepEqual(JSON.parse(m[1]), { 'c-clip': BASE + '/uploads/content/v1.mp4', 'c-photo': BASE + '/uploads/content/p1.jpg' });
  assert.ok(html.indexOf('var R=') < html.indexOf('</body>'));
});

test('compose: no end, nothing held -> only the base; a background photo is handed over too', () => {
  const plain = SlideCache.compose(PAGE, { base: BASE, fonts: {}, strip: {}, end: null });
  assert.ok(!/location\.hash/.test(plain) && !/var R=/.test(plain));
  assert.equal(plain.replace('<base href="http://server:3001/">', ''), PAGE);
  const bg = SlideCache.compose(PAGE, { base: BASE, fonts: {}, strip: { 'c-other': true } });
  assert.match(bg, /data-st-cid="c-other" style="background-image:url\(about:blank\)"/);
  assert.match(bg, /"c-other":"http:\/\/server:3001\/uploads\/content\/o.jpg"/);
});

test('compose: a restore URL cannot close the script it sits in', () => {
  const page = '<html><head></head><body><img data-st-cid="c" src="/uploads/content/a%3C%2Fscript%3E.png"><img data-st-cid="d" src="https://cdn/x</script>.png"></body></html>';
  const html = SlideCache.compose(page, { base: BASE, strip: { c: true, d: true } });
  const script = html.slice(html.indexOf('var R='), html.lastIndexOf('</script>'));
  assert.ok(!/<\/script/i.test(script));
});

test('ES5: slide-cache.js parses as ECMAScript 5 (Tizen 4.0 loads it even where it cannot use it)', () => {
  const acorn = require('acorn');
  for (const f of ['slide-cache.js', 'media-cache.js', 'player.js', 'app.js']) {
    assert.doesNotThrow(() => acorn.parse(fs.readFileSync(path.join(TIZEN, f), 'utf8'), { ecmaVersion: 5 }), f);
  }
});

// ------------------------------------------------------------------ the store

test('sync holds page then fonts; ready only with every font; mountSpec composes from disk', async () => {
  const srv = fakeServer();
  const be = fakeBackend(srv);
  const sc = new SlideCache(be, () => fakeMedia({ 'c-clip': { rev: 12 } }));
  const items = [slide()];
  assert.equal(sc.mountSpec(items[0], BASE, null), null, 'nothing held: the server URL is used');

  srv.up = false;
  await sc.sync(items, BASE, 'dev1');
  assert.equal(sc.isReady(items[0]), false, 'server gone before anything was held');

  srv.up = true;
  await sc.sync(items, BASE, 'dev1');
  assert.equal(sc.isReady(items[0]), true);
  assert.ok(srv.requests.includes(BASE + '/api/widgets/w1/render?device=dev1&rev=7'));
  assert.ok(srv.requests.includes(BASE + '/fonts/inter.woff2') && srv.requests.includes(BASE + '/fonts/u/abc.ttf'));

  sc.setItems(items);
  const spec = sc.mountSpec(items[0], BASE, 1767225600000);
  assert.equal(spec.sandbox, 'allow-scripts', 'never same-origin with the app');
  assert.match(spec.html, new RegExp('url\\(data:font/woff2;base64,' + FONT_BYTES.toString('base64').replace(/[+/]/g, '\\$&') + '\\)'),
    'the font bytes survive the x-user-defined round trip');
  assert.match(spec.html, /url\(data:font\/ttf;base64,/, 'an untyped uploaded .ttf gets its type from the extension');
  assert.match(spec.html, /data-st-cid="c-clip"[^>]*src="about:blank"/, 'the held clip is handed over');
  assert.match(spec.html, /data-st-cid="c-photo"[^>]*src="\/uploads\/content\/p1.jpg"/, 'not downloaded yet: the network, via <base>');

  // Offline afterwards: nothing is fetched again and the page still mounts.
  srv.up = false;
  const before = srv.requests.length;
  await sc.sync(items, BASE, 'dev1');
  assert.equal(srv.requests.length, before, 'a held page costs no request');
  assert.ok(sc.mountSpec(items[0], BASE, null));
});

test('a cold start: the index and files survive, a new instance mounts offline', async () => {
  const srv = fakeServer();
  const be = fakeBackend(srv);
  await new SlideCache(be, () => null).sync([slide()], BASE, 'dev1');
  srv.up = false;
  const again = new SlideCache(be, () => null);
  assert.ok(again.mountSpec(slide(), BASE, null), 'held across a reboot');
  assert.equal(again.mountSpec(slide({ widget_rev: 8 }), BASE, null), null, 'a newer rev is never answered with an older page');
  assert.equal(again.mountSpec(slide({ transparent_bg: true }), BASE, null), null, 'the transparent page is its own page (#986)');
});

test('an error page, a non-HTML answer or a full disk is not held', async () => {
  for (const [what, set] of [
    ['500', (s) => { s.pageStatus = 500; }],
    ['json', (s) => { s.pageType = 'application/json'; }],
  ]) {
    const srv = fakeServer(); set(srv);
    const sc = new SlideCache(fakeBackend(srv), () => null);
    await sc.sync([slide()], BASE, 'd');
    assert.equal(sc.isReady(slide()), false, what);
  }
  const srv = fakeServer();
  const be = fakeBackend(srv, { full: true });
  const sc = new SlideCache(be, () => null);
  await sc.sync([slide()], BASE, 'd');
  assert.equal(sc.isReady(slide()), false);
  assert.deepEqual(Object.keys(be.index ? be.index.pages : {}), [], 'the index never names bytes that are not there');
});

test('a page file gone from disk is dropped, and the server URL is used', async () => {
  const srv = fakeServer();
  const be = fakeBackend(srv);
  const sc = new SlideCache(be, () => null);
  await sc.sync([slide()], BASE, 'd');
  be.files.delete(sc.index.pages['w1_7_0'].file);
  assert.equal(sc.mountSpec(slide(), BASE, null), null);
  assert.equal(sc.index.pages['w1_7_0'], undefined);
});

test('prune: superseded revs and slides no longer played go; an empty payload prunes nothing', async () => {
  const srv = fakeServer();
  const be = fakeBackend(srv);
  const sc = new SlideCache(be, () => null);
  await sc.sync([slide(), slide({ widget_id: 'w2', widget_rev: 1 })], BASE, 'd');
  assert.deepEqual(Object.keys(sc.index.pages).sort(), ['w1_7_0', 'w2_1_0']);

  await sc.sync([], BASE, 'd');      // between playlists / unparsable snapshot: never a prune (#991)
  assert.deepEqual(Object.keys(sc.index.pages).sort(), ['w1_7_0', 'w2_1_0']);
  await sc.sync([{ content_id: 'c', mime_type: 'image/png' }].filter(() => false), BASE, 'd');
  assert.equal(Object.keys(sc.index.pages).length, 2);

  await sc.sync([slide({ widget_rev: 8 })], BASE, 'd');
  assert.deepEqual(Object.keys(sc.index.pages), ['w1_8_0'], 'old rev and the dropped slide are gone');
  assert.ok(be.removed.includes('orphan.html'), 'a file no entry names is reclaimed');
  assert.equal(Object.keys(sc.index.fonts).length, 2, 'fonts the kept page names are kept');

  await sc.sync([{ content_id: 'c1', mime_type: 'image/png' }], BASE, 'd');
  assert.deepEqual(Object.keys(sc.index.pages), [], 'a playlist without slides keeps no pages');
  assert.deepEqual(Object.keys(sc.index.fonts), [], 'nor their fonts');
});

test('wipe (screen deleted) removes everything', async () => {
  const srv = fakeServer();
  const be = fakeBackend(srv);
  const sc = new SlideCache(be, () => null);
  await sc.sync([slide()], BASE, 'd');
  sc.wipe();
  assert.deepEqual(sc.index.pages, {});
  assert.deepEqual(sc.index.fonts, {});
  assert.equal(be.files.size, 0);
});

test('answerMedia: held media at the listed rev as Blobs; nothing else, nothing too big', async () => {
  const srv = fakeServer();
  const be = fakeBackend(srv);
  const held = { 'c-clip': { rev: 12, size: 5e6 }, 'c-photo': { rev: 10 } /* stale rev */ };
  const sc = new SlideCache(be, () => fakeMedia(held));
  sc.setItems([slide()]);
  const files = sc.answerMedia(['c-clip', 'c-photo', 'c-remote', 'nope', 42]);
  assert.deepEqual(Object.keys(files), ['c-clip']);
  assert.deepEqual(files['c-clip'], { blob: 'wgt-private/st-media/c-clip', type: 'video/mp4' });
  sc.answerMedia(['c-clip']);
  assert.equal(be.reads.length, 1, 'a looping playlist does not re-read the clip every pass');

  held['c-clip'].size = SlideCache.MAX_BLOB_BYTES + 1;
  const big = new SlideCache(be, () => fakeMedia(held));
  big.setItems([slide()]);
  assert.equal(big.answerMedia(['c-clip']), null, 'too big to hold in memory: stays on the network');

  const noBlob = new SlideCache(fakeBackend(srv, { blobs: false }), () => fakeMedia({ 'c-clip': { rev: 12 } }));
  noBlob.setItems([slide()]);
  assert.equal(noBlob.answerMedia(['c-clip']), null);
  await noBlob.sync([slide()], BASE, 'd');
  assert.match(noBlob.mountSpec(slide(), BASE, null).html, /data-st-cid="c-clip"[^>]*src="\/uploads\/content\/v1.mp4"/,
    'a panel that cannot hand bytes over never blanks a reference');
});

test('listen: answers only a frame on this page, with st-slide-media-reply', () => {
  let handler;
  const posted = [];
  const frameWin = { postMessage: (m) => posted.push(m) };
  const win = {
    addEventListener: (t, fn) => { assert.equal(t, 'message'); handler = fn; },
    document: { querySelectorAll: () => [{ contentWindow: frameWin }] },
  };
  const sc = { answerMedia: (ids) => ({ [ids[0]]: 'BLOB' }) };
  SlideCache.listen(win, () => sc);
  handler({ data: { type: 'st-slide-media', ids: ['c1'] }, source: { postMessage: () => assert.fail('a stranger') } });
  handler({ data: { type: 'st-slide-fonts', paths: [] }, source: frameWin });
  handler({ data: { type: 'st-slide-media', ids: ['c1'] }, source: frameWin });
  assert.deepEqual(posted, [{ type: 'st-slide-media-reply', files: { c1: 'BLOB' } }]);
});

// ------------------------------------------------------------------ player wiring (real player.js)

function makeEl() {
  const el = {
    tag: '', style: {}, attrs: {}, children: [], _src: '',
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); },
    querySelector() { return null; },
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    classList: { add() {}, remove() {}, contains() { return false; } },
  };
  Object.defineProperty(el, 'src', { get() { return this._src; }, set(v) { this._src = v; } });
  Object.defineProperty(el, 'innerHTML', { get() { return ''; }, set() { el.children = []; } });
  return el;
}

function loadPlayer(slideCache) {
  const sandbox = {
    console, Date,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'en' },
  };
  sandbox.document = { createElement: (tag) => { const e = makeEl(); e.tag = tag; return e; } };
  sandbox.window = sandbox;
  sandbox.__stSlideCache = slideCache;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(TIZEN, 'player.js'), 'utf8'), sandbox, { filename: 'player.js' });
  return sandbox;
}

const frames = (stage) => stage.children.filter((c) => c.tag === 'iframe');

test('player: a held slide mounts sandboxed from srcdoc with its #st-end; not held -> the server URL', () => {
  const calls = [];
  const sc = { mountSpec: (it, base, end) => { calls.push({ id: it.widget_id, base, end }); return it.widget_id === 'held' ? { html: '<html>held</html>', sandbox: 'allow-scripts' } : null; } };
  const sb = loadPlayer(sc);
  const stage = makeEl();
  const player = new sb.PlaylistPlayer(stage, () => 'http://server', () => 'dev1');
  const image = { content_id: 'c1', mime_type: 'image/png', duration_sec: 10 };

  player.load([{ widget_id: 'held', widget_type: 'slide', widget_rev: 3, duration_sec: 10 }, image]);
  let f = frames(stage).pop();
  assert.equal(f.attrs.sandbox, 'allow-scripts');
  assert.equal(f.srcdoc, '<html>held</html>');
  assert.equal(f.src, '', 'no network request for a held page');
  assert.equal(calls[0].base, 'http://server');
  assert.ok(calls[0].end > Date.now(), 'the exit end is handed to the held page');

  const stage2 = makeEl();
  const player2 = new sb.PlaylistPlayer(stage2, () => 'http://server', () => 'dev1');
  player2.load([{ widget_id: 'live', widget_type: 'slide', widget_rev: 4, duration_sec: 10 }, image]);
  f = frames(stage2).pop();
  assert.equal(f.attrs.sandbox, undefined, 'the server page is framed exactly as before');
  assert.match(f.src, /^http:\/\/server\/api\/widgets\/live\/render\?device=dev1&rev=4#st-end=\d+$/);
});

test('player: a slide cache that throws never breaks a widget', () => {
  const sb = loadPlayer({ mountSpec: () => { throw new Error('disk on fire'); } });
  const stage = makeEl();
  const player = new sb.PlaylistPlayer(stage, () => 'http://server', () => '');
  player.load([{ widget_id: 'w', widget_type: 'slide', widget_rev: 1, duration_sec: 10 }]);
  assert.match(frames(stage).pop().src, /\/api\/widgets\/w\/render\?d=&rev=1$/);
});

test('wiring: zones and wall zones use the held page; app.js sweeps pages, adds media, wipes on delete', () => {
  const src = fs.readFileSync(path.join(TIZEN, 'player.js'), 'utf8');
  assert.match(src, /var wHeld = stHeldWidget\(a, this\.getBase\(\), wEnd\);/);
  assert.match(src, /if \(wHeld\) stMountHeld\(wf, wHeld\);/);
  assert.match(src, /var wzHeld = stHeldWidget\(a, this\.getBase\(\), null\);/);
  assert.match(src, /if \(wzHeld\) stMountHeld\(wzf, wzHeld\);/);
  const app = fs.readFileSync(path.join(TIZEN, 'app.js'), 'utf8');
  assert.match(app, /sc\.setItems\(mcItems\); mcItems = window\.SlideCache\.withMedia\(mcItems\);/);
  assert.match(app, /sc\.sync\(scItems, mcBase, deviceId\)/);
  assert.match(app, /dsc\.wipe\(\)/);
  // The suspended branch returns before the caching block: a suspension never prunes (#991).
  const susp = app.indexOf('if (payload.suspended) {');
  const cacheBlock = app.indexOf('sc.setItems(mcItems)');
  assert.ok(susp > 0 && susp < cacheBlock);
  assert.ok(app.slice(susp, cacheBlock).includes('return;'));
  const html = fs.readFileSync(path.join(TIZEN, '..', 'index.html'), 'utf8');
  assert.ok(html.indexOf('js/media-cache.js') < html.indexOf('js/slide-cache.js') && html.indexOf('js/slide-cache.js') < html.indexOf('js/app.js'));
});
