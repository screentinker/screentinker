'use strict';

// The Content Library page's frontend rules, without a browser: the pure helpers are evaluated from
// the real module sources (imports stripped, the few they use stubbed), and the page-level rules are
// checked against the source, as the other dashboard guards do.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..', 'frontend', 'js');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** Run an ES module's source as a script: imports dropped, `export` keywords removed. */
function load(file, names, ctx = {}) {
  const src = read(file)
    .replace(/^import .*?;\r?\n/gm, '')
    .replace(/^export (const|function|async function|let) /gm, '$1 ')
    .replace(/^export \{[^}]*\};?$/gm, '');
  const box = { module: {}, URL, console, ...ctx };
  vm.runInNewContext(`${src}\nmodule.exports = { ${names.join(', ')} };`, box);
  return box.module.exports;
}
const plain = (v) => JSON.parse(JSON.stringify(v));   // objects made in the vm realm
const tStub = (k, v) => (v ? `${k}:${JSON.stringify(v)}` : k);

const add = load('components/library/add-content.js', ['youtubeId', 'liveKind', 'detectMediaType', 'treeOrder', 'UPLOAD_ACCEPT'], { t: tStub, esc: String });
const tnStub = (k, n, v) => `${k}#${n}:${JSON.stringify(v || {})}`;
const meta = load('components/library/content-meta.js', ['typeOf', 'statusOf', 'usageText', 'thumbOf', 'durationOf', 'dimensionsOf', 'formatDuration', 'formatSize', 'sourceOf', 'isStoredFile', 'isHeic', 'convertedCodecHint', 'playlistChoices'], { t: tStub, tn: tnStub });
const inspectorDetails = load('components/library/inspector.js', ['detailsFor'], {
  t: tStub, ...meta, creditLine: () => '',
});

test('YouTube: the form accepts exactly what the server accepts', () => {
  // routes/content.js extractYoutubeId, copied from the source so a change there fails here.
  const route = fs.readFileSync(path.join(__dirname, '..', 'routes', 'content.js'), 'utf8').replace(/\r\n/g, '\n');
  const body = route.slice(route.indexOf('function extractYoutubeId'), route.indexOf('\n}\n', route.indexOf('function extractYoutubeId')) + 2);
  const server = vm.runInNewContext(`${body}; extractYoutubeId`);
  const cases = ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/shorts/abcdefghijk',
    'https://www.youtube.com/embed/abcdefghijk?start=3', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ',
    'https://vimeo.com/123', 'https://www.youtube.com/live/abcdefghijk', 'not a link', ''];
  for (const c of cases) assert.equal(add.youtubeId(c), server(c), c);
});

test('live stream: the inline check never refuses what the server accepts, nor the reverse', () => {
  const { classifyLiveUrl } = require('../lib/remote-url');
  const cases = ['http://10.0.0.5/live/stream.m3u8', 'https://cdn.example.com/a/index.m3u8?token=x', 'https://cdn.example.com/hls/channel1',
    'rtsp://user:pass@192.168.1.20:554/stream1', 'rtsp://cam.local/s', 'https://user:pw@cdn.example.com/x.m3u8',
    'https://example.com/video.mp4', 'ftp://x/y.m3u8', 'hello'];
  for (const c of cases) {
    const ok = !classifyLiveUrl(c).error;
    assert.equal(!!add.liveKind(c), ok, c);
  }
});

test('media URL: the type is detected from the extension, and only when the link says', () => {
  assert.equal(add.detectMediaType('https://example.com/a/b/Promo.MP4?x=1'), 'video/mp4');
  assert.equal(add.detectMediaType('https://example.com/poster.webp'), 'image/webp');
  assert.equal(add.detectMediaType('https://example.com/track.mp3'), 'audio/mpeg');
  assert.equal(add.detectMediaType('https://example.com/download?id=7'), null, 'no extension: the user is asked');
  assert.equal(add.detectMediaType('nonsense'), null);
});

test('the uploader is offered exactly what it takes: media, bundles and PDFs', () => {
  assert.equal(add.UPLOAD_ACCEPT, 'video/*,image/*,audio/*,.zip,.wgt,.pdf,application/pdf');
  const lib = read('views/content-library.js');
  assert.equal(lib.match(/id="fileInput"[^>]*accept="([^"]+)"/)[1], add.UPLOAD_ACCEPT, 'the page and the modal agree');
});

test('library navigation distinguishes the root, all content and a specific folder', () => {
  const src = read('views/content-library.js');
  const en = read('i18n/en.js');
  assert.match(en, /'library\.nav\.root': 'Root'/);
  const treeBlock = src.slice(src.indexOf('<ul class="lib-tree"'), src.indexOf('${visible.map((f) => {'));
  assert.match(treeBlock, /data-folder=""[\s\S]*icons\.root[\s\S]*t\('library\.nav\.root'\)/);
  assert.doesNotMatch(treeBlock, /lib-tree-spacer/, 'Root sits flush left as the parent of top-level folders');
  assert.doesNotMatch(treeBlock, /lib-nav-count/, 'Root matches other folders and shows no item count');
  assert.doesNotMatch(src, /querySelector\('\[data-nav="all"\]'\)/, 'All content is no longer a legacy root drop target');
  const crumbBlock = src.slice(src.indexOf('const parts ='), src.indexOf('const last = parts.length - 1;'));
  const crumbsFor = (l, folders = []) => plain(vm.runInNewContext(
    `${crumbBlock} parts`,
    {
      l,
      t: tStub,
      locationLabel: () => `label:${l.kind}`,
      folderById: () => new Map(folders.map((f) => [f.id, f])),
    },
  ));
  assert.deepEqual(crumbsFor({ kind: 'folder', folderId: null }), [{ label: 'library.nav.root', nav: { kind: 'folder', folderId: null } }]);
  assert.deepEqual(
    crumbsFor({ kind: 'folder', folderId: 'child' }, [{ id: 'parent', name: 'Parent', parent_id: null }, { id: 'child', name: 'Child', parent_id: 'parent' }]),
    [
      { label: 'library.nav.root', nav: { kind: 'folder', folderId: null } },
      { label: 'Parent', nav: { kind: 'folder', folderId: 'parent' } },
      { label: 'Child', nav: { kind: 'folder', folderId: 'child' } },
    ],
  );
  assert.deepEqual(crumbsFor({ kind: 'recent', folderId: null }), [
    { label: 'library.nav.all', nav: { kind: 'all' } },
    { label: 'label:recent' },
  ]);
  const query = src.slice(src.indexOf('const query = {', src.indexOf('async function loadContent()')));
  const folderFor = (kind, folderId = null) => vm.runInNewContext(
    query.slice(0, query.indexOf('};') + 2) + ' query.folderId',
    { l: { kind, folderId }, state: {}, PAGE_SIZE: 48, focusId: null });
  assert.equal(folderFor('all'), undefined);
  assert.equal(folderFor('folder', null), null);
  assert.equal(folderFor('folder', 'campaigns'), 'campaigns');
});

test('moving a single checked file clears its selection and keeps unrelated checks', () => {
  const src = read('views/content-library.js');
  const state = { selected: new Map([['a', {}], ['b', {}]]), lastClickedId: 'a' };
  let reloads = 0;
  const move = src.slice(src.indexOf('function afterMove('), src.indexOf('function moveDialog('));
  vm.runInNewContext(move + "afterMove(['a']);", { state, scheduleReload: () => reloads++ });
  assert.deepEqual([...state.selected.keys()], ['b']);
  assert.equal(state.lastClickedId, null);
  assert.equal(reloads, 1);
});

test('folders are listed in tree order with their depth, siblings by name', () => {
  const f = (id, name, parent_id = null) => ({ id, name, parent_id });
  const out = add.treeOrder([f('c', 'Campaigns'), f('l', 'Lobby'), f('a', 'Autumn 2026', 'c'), f('b', 'brand'), f('s', 'Spring', 'c'), f('x', 'Orphan', 'gone')]);
  assert.deepEqual(plain(out.map((o) => [o.name, o.depth])), [['brand', 0], ['Campaigns', 0], ['Autumn 2026', 1], ['Spring', 1], ['Lobby', 0], ['Orphan', 0]]);
});

test('status is a real state of the row; expired wins, then a failing sync, then a pending draft', () => {
  const now = Math.floor(Date.now() / 1000);
  assert.equal(meta.statusOf({ is_active: 1 }).key, 'ready');
  assert.equal(meta.statusOf({ is_active: 1, has_draft: true }).key, 'review');
  assert.equal(meta.statusOf({ is_active: 1, has_draft: true, sync_problem: true }).key, 'attention');
  assert.equal(meta.statusOf({ is_active: 1, sync_problem: true, expires_at: now - 5 }).key, 'expired');
  assert.equal(meta.statusOf({ is_active: 0 }).key, 'expired');
  assert.equal(meta.statusOf({ is_active: 1 }).tone, 'ok');
});

test('"Unused" only when nothing references the item; otherwise the real playlist count', () => {
  assert.equal(meta.usageText({ usage: { playlists: 0, in_use: false } }), 'library.usage.unused');
  assert.equal(meta.usageText({ usage: { playlists: 0, in_use: true } }), 'library.usage.elsewhere', 'on a wall, not in a playlist: never "Unused"');
  assert.equal(meta.usageText({ usage: { playlists: 3, in_use: true } }), 'library.usage.playlists_other:{"count":3}');
  assert.equal(meta.usageText({ usage: { playlists: 1, in_use: true } }), 'library.usage.playlists_one:{"count":1}');
  assert.equal(meta.usageText({}), '', 'no usage data (an older remote node): say nothing');
});

test('no fake metadata: streams, inputs and holds have no duration, no file, and no <img>', () => {
  const hdmi = { id: 'h', mime_type: 'video/hdmi-in', remote_url: 'hdmi://1', duration_sec: 10 };
  const hls = { id: 's', mime_type: 'video/hls', remote_url: 'http://x/a.m3u8' };
  const hold = { id: 'o', mime_type: 'application/x-st-hold', remote_url: 'hold://freeze', duration_sec: 5 };
  for (const c of [hdmi, hls, hold]) {
    assert.equal(meta.thumbOf(c), null, c.mime_type);
    assert.equal(meta.durationOf(c), '', c.mime_type);
    assert.equal(meta.isStoredFile(c), false, c.mime_type);
  }
  assert.equal(meta.thumbOf({ id: 'r', mime_type: 'image/jpeg', remote_url: 'http://plain.example/a.jpg' }), null, 'an http image would be blocked by the CSP');
  assert.deepEqual(plain(meta.thumbOf({ id: 'v', mime_type: 'video/mp4', filepath: 'v.mp4', thumbnail_path: 't.jpg' })), { src: '/api/content/v/thumbnail', auth: true });
  assert.equal(meta.formatDuration(30), '00:30');
  assert.equal(meta.formatDuration(3725), '1:02:05');
  assert.equal(meta.durationOf({ mime_type: 'video/mp4', duration_sec: 222 }), '03:42');
  assert.equal(meta.dimensionsOf({ width: 1920, height: 1080 }), '1920 × 1080');
});

test('the inspector names every kind of reference the server reports', () => {
  const lib = fs.readFileSync(path.join(__dirname, '..', 'lib', 'content-library.js'), 'utf8');
  const kinds = [...lib.slice(lib.indexOf('const elsewhere = {'), lib.indexOf('};', lib.indexOf('const elsewhere = {'))).matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
  assert.deepEqual(kinds.sort(), ['corporate', 'schedules', 'screens', 'slides', 'walls', 'widgets']);
  const en = read('i18n/en.js');
  for (const k of kinds) assert.ok(en.includes(`'library.inspector.elsewhere_${k}'`), k);
});

test('the inspector separates edit-dialog metadata and media settings', () => {
  const { facts, extended: rows } = inspectorDetails.detailsFor({
    id: 'yt', filename: 'Tour', mime_type: 'video/youtube',
    remote_url: 'https://youtube.com/watch?v=video',
    meta: '{"department":"sales","languages":["en","fr"]}',
    unstable_connection: true, captions_enabled: false, captions_lang: 'fr',
  });
  const value = (key) => rows.find(([label]) => label === key)?.[1];
  assert.equal(value('content.label_meta'), 'department=sales\nlanguages=["en","fr"]');
  assert.equal(value('content.label_unstable_connection'), 'library.inspector.detail_enabled');
  assert.equal(value('content.label_captions_enabled'), 'library.inspector.detail_disabled');
  assert.equal(value('content.label_captions_lang'), 'fr');
  assert.ok(facts.some(([key]) => key === 'library.col.type'));
  assert.ok(facts.some(([key, val]) => key === 'content.label_mime_type' && val === 'video/youtube'));
  assert.ok(!facts.some(([key]) => key === 'content.label_meta'));
  assert.ok(!rows.some(([key]) => key === 'content.label_subtitle_file'), 'uploaded-video settings are not shown for a YouTube item');

  const { extended: uploaded } = inspectorDetails.detailsFor({
    id: 'mp4', filename: 'Tour.mp4', mime_type: 'video/mp4', filepath: 'tour.mp4',
    subtitle_url: '/subtitles/tour.vtt', subtitle_lang: 'ja',
    audio_guide_enabled: 1, video_prerotated: 0,
  });
  const uploadedValue = (key) => uploaded.find(([label]) => label === key)?.[1];
  assert.equal(uploadedValue('content.label_subtitle_file'), 'library.inspector.file_attached');
  assert.equal(uploadedValue('content.label_subtitle_lang'), 'ja');
  assert.equal(uploadedValue('content.audio_guide_enable'), 'library.inspector.detail_enabled');
  assert.equal(uploadedValue('content.tvsafe.prerotated_short'), 'library.inspector.detail_disabled');

  const { extended: camera } = inspectorDetails.detailsFor({
    id: 'camera', mime_type: 'video/rtsp',
    remote_url: 'rtsp://viewer:secret@camera.example/live?token=private',
    tls_self_signed: 1,
    fisheye: '{"mount":"wall","pan":12,"tilt":5,"zoom":80,"lens_fov":180,"rotation":0,"touch":true}',
    onvif: '{"manufacturer":"Acme","model":"Cam 1","ptz":true}',
  });
  const cameraValue = (key) => camera.find(([label]) => label === key)?.[1];
  assert.equal(cameraValue('library.inspector.tls_self_signed'), 'library.inspector.detail_disabled');
  const { extended: verifiedCamera } = inspectorDetails.detailsFor({
    mime_type: 'video/rtsp', tls_self_signed: 0,
  });
  assert.equal(verifiedCamera.find(([key]) => key === 'library.inspector.tls_self_signed')?.[1], 'library.inspector.detail_enabled');
  const imageDetails = inspectorDetails.detailsFor({ mime_type: 'image/png' });
  assert.deepEqual(plain(imageDetails.extended), [['content.image_as_video.title', 'common.loading', {
    'data-image-as-video-status': '', 'aria-live': 'polite',
  }]]);
  const noExtendedData = inspectorDetails.detailsFor({ mime_type: 'image/png', remote_url: 'https://example.com/image.png' });
  assert.deepEqual(plain(noExtendedData.extended), []);
  const source = read('components/library/inspector.js');
  assert.match(source, /<dl class="lib-insp-facts">[\s\S]*\$\{extended\.length \? `<dl class="lib-insp-facts">/);
  assert.match(source, /Object\.entries\(attrs \|\| \{\}\)/);
});

/* ---------------- the upload queue, with the uploader stubbed ---------------- */

function fakeDom() {
  const byId = new Map();
  const el = () => ({
    _html: '', className: '', id: '', dataset: {}, children: [],
    set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
    setAttribute() {}, addEventListener() {}, remove() { byId.delete(this.id); },
    querySelector() { return null; }, contains() { return false },
  });
  const body = { appendChild(e) { byId.set(e.id, e); }, children: [] };
  return { document: { getElementById: (id) => byId.get(id) || null, createElement: el, body, activeElement: null }, byId };
}

// api.js uploadContext stand-ins: the workspace the files were queued in is still the current one, or
// another tab has switched it (headers() then throws, as the real one does).
const sameWorkspace = { bind: () => ({ workspaceId: 'ws-a', headers: () => ({ Authorization: 'Bearer a' }) }) };

test('upload queue: a failed file is that file’s problem — the rest still upload, into the destination', async () => {
  const calls = [];
  const { document } = fakeDom();
  const q = load('components/library/upload-queue.js', ['enqueue', 'onUploaded', 'activeCount', 'setPdfImporter'], {
    document, t: tStub, esc: String, setTimeout, clearTimeout, AbortController, isHeic: meta.isHeic, convertedCodecHint: meta.convertedCodecHint,
    uploadContext: sameWorkspace,
    isPdf: (f) => /\.pdf$/.test(f.name),
    confirmDialog: async () => true,
    uploadFileResumable: async (file, o) => {
      calls.push([file.name, o.folderId]);
      o.onProgress(file.size / 2, file.size);
      o.onProgress(file.size, file.size);   // every byte sent: processing
      if (file.name === 'bad.png') throw new Error('Unsupported file type');
      return { id: 'id-' + file.name };
    },
  });
  const done = [];
  q.onUploaded(({ created }) => done.push(created.id));
  q.enqueue([{ name: 'a.png', size: 10 }, { name: 'bad.png', size: 10 }, { name: 'c.mp4', size: 10 }], { folderId: 'f1', folderLabel: 'Lobby' });
  for (let i = 0; i < 50 && q.activeCount(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls.map((c) => c[0]), ['a.png', 'bad.png', 'c.mp4'], 'one at a time, in order, none skipped');
  assert.ok(calls.every((c) => c[1] === 'f1'), 'every file goes to the destination');
  assert.deepEqual(done, ['id-a.png', 'id-c.mp4']);
});

test('upload queue: "processing" is a state of its own, between the last byte and the new row', () => {
  const src = read('components/library/upload-queue.js');
  assert.match(src, /if \(total && sent >= total\) it\.state = 'processing'/);
  assert.match(src, /uploadFileResumable\(it\.file/, 'per file, not uploadFilesResumable (which stops at the first failure)');
  assert.doesNotMatch(src, /import \{[^}]*uploadFilesResumable|await uploadFilesResumable\(/);
});

test('upload queue: a file queued in one workspace is not sent after another tab switched workspace; it says why', async () => {
  const calls = [];
  const { document, byId } = fakeDom();
  let switched = false;
  const binding = { workspaceId: 'ws-a', headers() { if (switched) throw Object.assign(new Error('switched in another tab: ws-a'), { code: 'workspace_changed' }); return {}; } };
  const q = load('components/library/upload-queue.js', ['enqueue', 'activeCount'], {
    document, t: tStub, esc: String, setTimeout, clearTimeout, AbortController, isHeic: meta.isHeic, convertedCodecHint: meta.convertedCodecHint,
    uploadContext: { bind: () => binding },
    isPdf: () => false, confirmDialog: async () => true,
    uploadFileResumable: async (file, o) => {
      calls.push([file.name, o.binding === binding]);
      o.onProgress(file.size, file.size);
      switched = true;              // another tab switches while the first file finishes
      return { id: 'id-' + file.name };
    },
  });
  q.enqueue([{ name: 'a.png', size: 10 }, { name: 'b.png', size: 10 }]);
  for (let i = 0; i < 50 && q.activeCount(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls, [['a.png', true]], 'the first file used the binding from when it was queued; the second was never sent');
  const html = byId.get('libUploadTray').innerHTML;
  assert.match(html, /is-failed/);
  assert.match(html, /switched in another tab: ws-a/, 'the tray says why');
  assert.match(read('components/library/upload-queue.js'), /const binding = uploadContext\.bind\(\);/, 'bound when queued, not when sent');
});

test('HEIC: flagged by the sniffed mime (or the stored extension), never by the name it was given', () => {
  for (const m of ['image/heic', 'image/heif', 'image/HEIC', 'image/heic-sequence', 'image/heif-sequence']) {
    assert.equal(meta.isHeic({ mime_type: m, filepath: 'x.heic' }), true, m);
  }
  // An iPhone photo that reached the library as a JPEG keeps its name; the bytes decide.
  assert.equal(meta.isHeic({ mime_type: 'image/jpeg', filename: 'IMG_0001.HEIC', filepath: 'a.jpg' }), false);
  for (const m of ['image/avif', 'image/png', 'video/mp4', 'video/quicktime', 'video/youtube']) assert.equal(meta.isHeic({ mime_type: m }), false, m);
  assert.equal(meta.isHeic({ mime_type: null, filepath: 'u.heic' }), true, 'no mime: the content-derived extension');
  assert.equal(meta.isHeic({ mime_type: '', filepath: 'u.HEIF' }), true);
  assert.equal(meta.isHeic({ filepath: 'u.jpg' }), false);
  assert.equal(meta.isHeic(null), false);
  assert.equal(meta.isHeic({}), false);
});

test('HEIC: an icon instead of a broken thumbnail, unless the server did make one', () => {
  assert.equal(meta.thumbOf({ id: 'h', mime_type: 'image/heic', filepath: 'h.heic' }), null);
  assert.deepEqual(plain(meta.thumbOf({ id: 'h', mime_type: 'image/heic', filepath: 'h.heic', thumbnail_path: 't.jpg' })), { src: '/api/content/h/thumbnail', auth: true });
  assert.deepEqual(plain(meta.thumbOf({ id: 'j', mime_type: 'image/jpeg', filepath: 'j.jpg' })), { src: '/api/content/j/file', auth: true }, 'other images unchanged');
});

test('upload queue: a HEIC upload succeeds, says it will not play on most screens, and the tray stays up', async () => {
  const { document, byId } = fakeDom();
  const timers = [];
  const q = load('components/library/upload-queue.js', ['enqueue', 'onUploaded', 'activeCount'], {
    document, t: tStub, esc: String, clearTimeout, AbortController, isHeic: meta.isHeic, convertedCodecHint: meta.convertedCodecHint,
    uploadContext: sameWorkspace,
    setTimeout: (fn, ms) => { timers.push(ms); return 0; },
    isPdf: () => false, confirmDialog: async () => true,
    uploadFileResumable: async (file, o) => {
      o.onProgress(file.size, file.size);
      return file.name.endsWith('.heic') ? { id: 'h', mime_type: 'image/heic', filepath: 'h.heic' } : { id: 'j', mime_type: 'image/jpeg', filepath: 'j.jpg' };
    },
  });
  const done = [];
  q.onUploaded(({ created }) => done.push(created.id));
  q.enqueue([{ name: 'IMG_0001.heic', size: 10 }, { name: 'ok.jpg', size: 10 }]);
  for (let i = 0; i < 50 && q.activeCount(); i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(done, ['h', 'j'], 'the HEIC upload is not refused');
  const html = byId.get('libUploadTray').innerHTML;
  assert.equal((html.match(/library\.heic\.hint/g) || []).length, 1, 'the warning is on the HEIC file only');
  assert.match(html, /class="lib-tray-meta lib-tray-warn"/);
  assert.ok(!timers.includes(6000), 'no auto-hide while a warning is unread');
});

test('HEIC: the library card, table row, inspector and playlist rows all say so, escaped', () => {
  const lib = read('views/content-library.js');
  assert.match(lib, /const heicTag = \(c\) => \(isHeic\(c\) \? `<span class="lib-warn-tag" title="\$\{esc\(t\('library\.heic\.hint'\)\)\}">\$\{esc\(t\('library\.heic\.badge'\)\)\}<\/span>` : ''\);/);
  const cards = lib.slice(lib.indexOf('function gridHtml()'), lib.indexOf('function wireResults('));
  assert.equal((cards.match(/\$\{heicTag\(c\)\}/g) || []).length, 2, 'grid card and table row');
  // QA pass 9: the same two places say when a video plays only as the server's H.264 copy.
  assert.equal((cards.match(/\$\{heicTag\(c\)\}\$\{codecTag\(c\)\}/g) || []).length, 2, 'grid card and table row: codec tag');
  assert.match(lib, /!skippedIds\.has\(c\.id\) && isHeic\(c\)\)\) showToast\(t\('library\.heic\.playlist_added'\)/, 'adding one to a playlist warns, unless it was skipped');
  assert.match(read('components/library/inspector.js'), /\$\{isHeic\(c\) \? `<p class="lib-field-help lib-heic-note">\$\{esc\(t\('library\.heic\.hint'\)\)\}<\/p>` : ''\}/);
  assert.match(read('views/playlists.js'), /isHeic\(item\) \? `<span [^`]*title="\$\{esc\(t\('library\.heic\.hint'\)\)\}">\$\{esc\(t\('library\.heic\.badge'\)\)\}<\/span>`/);
  const en = read('i18n/en.js');
  for (const k of ['library.heic.badge', 'library.heic.hint', 'library.heic.playlist_added']) assert.ok(en.includes(`'${k}':`), k);
});

/* ---------------- page rules, from the source ---------------- */

test('cards and rows carry no Edit or red Delete button: those live in the overflow menu', () => {
  const lib = read('views/content-library.js');
  const cards = lib.slice(lib.indexOf('function gridHtml()'), lib.indexOf('function wireResults('));
  assert.doesNotMatch(cards, /btn-danger|data-delete-content|data-edit-content/);
  assert.match(cards, /\$\{moreBtn\(c\)\}/, 'an overflow menu per card');
  assert.match(cards, /<td class="lib-col-actions">\$\{moreBtn\(c\)\}/, 'and per row');
  assert.match(lib, /const moreBtn = [^\n]*aria-haspopup="menu" aria-expanded="false" aria-label="\$\{esc\(t\('library\.actions_for'/);
  assert.match(lib, /const checkbox = [^\n]*aria-label="\$\{esc\(t\('library\.select_item'/, 'every checkbox has an accessible name');
  assert.match(lib, /label: t\('library\.menu\.delete'\), danger: true/);
});

test('the modal is a real dialog: labelled, Escape, focus kept inside, background inert, focus returned', () => {
  const d = read('components/library/dialog.js');
  assert.match(d, /role="dialog" aria-modal="true" aria-labelledby="\$\{id\}-title"/);
  assert.match(d, /e\.key === 'Escape'/);
  assert.match(d, /e\.key !== 'Tab'/);
  assert.match(d, /el\.inert = true/);
  assert.match(d, /opener\.focus\(\)/);
});

test('Canva appears only where it can work, and Connect only where the OAuth flow exists', () => {
  const a = read('components/library/add-content.js');
  assert.match(a, /c\.configured \|\| c\.can_manage \|\| c\.config_error/);
  assert.match(a, /else if \(c\.configured\) action = .*canva-connect/);
  assert.match(a, /api\.post\('\/canva\/connect'/);
});

test('no invented sources: every tile posts to a route the server has', () => {
  const a = read('components/library/add-content.js');
  const tiles = [...a.slice(a.indexOf('function sources()'), a.indexOf('function destFooter()')).matchAll(/key: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(tiles, ['url', 'youtube', 'doc', 'stream', 'onvif', 'hdmi', 'stock', 'canva', 'migrate']);
  // 3.0 switch to ScreenTinker: the tile leaves for its own wizard (routes/migrate.js) instead of a form.
  assert.ok(a.includes("window.location.hash = '#/migrate'"));
  for (const call of ['api.addRemoteContent(', 'api.addYoutubeContent(', "api.post('/widgets'", "api.post('/onvif/cameras'", 'api.addHlsContent(', 'opts.onOpenCanva(', 'opts.onOpenCloudFolders(', 'mountStockPicker(']) {
    assert.ok(a.includes(call), call);
  }
  assert.doesNotMatch(a, /drive\.google|dropbox|vimeo/i);
});

test('the view preference is stored the way the dashboard stores its other view settings', () => {
  const lib = read('views/content-library.js');
  assert.match(lib, /const VIEW_KEY = 'st\.library\.view'/);
  assert.match(lib, /try \{ localStorage\.setItem\(VIEW_KEY, v\); \} catch/);
});

test('hold stays: the playlist editor adds it as a step, reusing one hold row per mode', () => {
  const pl = read('views/playlists.js');
  assert.match(pl, /id="addHoldBtn"/);
  assert.match(pl, /rows\.find\(\(c\) => c\.remote_url === `hold:\/\/\$\{mode\}`\)/);
  assert.match(pl, /api\.addPlaylistItem\(playlistId, \{ content_id: hold\.id, duration_sec: secs \}\)/);
});

/*
 * hands-2: after onboarding, "Add to playlist" said there was no playlist, though the screens were
 * playing one: the auto-generated "<Screen> playlist" was filtered out.
 */
test('Add to playlist offers the playlists screens play, auto-generated ones included, labelled with their screens', () => {
  const list = plain(meta.playlistChoices([
    { id: 'p-zebra', name: 'Zebra', display_count: 0 },
    { id: 'p-auto', name: 'Lobby browser playlist', is_auto_generated: 1, display_count: 2 },
    { id: 'p-sched', name: 'Scheduled: promo', is_auto_generated: 1, display_count: 0 },
    { id: 'p-smart', name: 'Smart', smart_rules: '{"tags":["x"]}', display_count: 3 },
    { id: 'p-alpha', name: 'alpha', display_count: 1 },
  ]));
  assert.deepEqual(list.map((p) => p.id), ['p-alpha', 'p-auto', 'p-zebra'], 'on-screen playlists first, then by name; smart and unplayed generated ones left out');
  assert.equal(list.find((p) => p.id === 'p-auto').label, 'library.playlist.label_screens#2:{"name":"Lobby browser playlist"}');
  assert.equal(list.find((p) => p.id === 'p-zebra').label, 'Zebra', 'a playlist no screen plays is just its name');
  assert.deepEqual(plain(meta.playlistChoices(null)), []);

  const src = read('views/content-library.js');
  const fn = src.slice(src.indexOf('async function playlistDialog'), src.indexOf('/* ================================ folders'));
  assert.ok(fn.includes('playlistChoices(playlists)'), 'the dialog uses the shared helper');
  assert.ok(!/is_auto_generated/.test(fn), 'and no longer filters generated playlists itself');
  assert.match(fn, /\$\{esc\(p\.label\)\}/, 'the label is escaped');
  assert.match(fn, /tn\('library\.playlist\.shared_note', pl\.screens\)/, 'choosing a playlist says how many screens it changes');
  for (const k of ['label_screens_one', 'label_screens_other', 'shared_note_one', 'shared_note_other']) {
    assert.ok(read('i18n/en.js').includes(`'library.playlist.${k}'`), k);
  }
});
