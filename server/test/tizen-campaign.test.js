'use strict';

/*
 * 3.0 campaigns on Tizen (tizen/js/campaign.js, docs/layouts-and-campaigns.md part 3): a playlist
 * whose items can be WHOLE LAYOUTS. The REAL tizen/js/player.js (PlaylistPlayer + ZoneRenderer) and
 * campaign.js run in a vm with a DOM shim and manual timers, the harness of
 * tizen-zone-see-through.test.js and tizen-wall-zones.test.js. Behaviour mirrors the web player
 * (runCampaignStep in server/player/index.html) and Android (Campaign.kt / CampaignPlayer.kt).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const TIZEN = path.join(ROOT, 'tizen', 'js');
const read = (f) => fs.readFileSync(path.join(TIZEN, f), 'utf8');
// Values built inside the vm have the vm's prototypes; compare them as plain data.
const plain = (v) => JSON.parse(JSON.stringify(v));

function makeEl(tag) {
  const el = {
    tag, style: {}, attrs: {}, children: [], _html: '', _src: '', contentWindow: null, parentNode: null,
    paused: false, ended: false, loop: false, muted: false, readyState: 4, currentTime: 0, duration: 30,
    complete: true, naturalWidth: 100, clientWidth: 1920, clientHeight: 1080,
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const tags = sel.split(',').map((s) => s.trim());
      const out = [];
      const walk = (n) => { for (const c of n.children) { if (tags.includes(c.tag)) out.push(c); walk(c); } };
      walk(this);
      return out;
    },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    load() {}, pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); },
  };
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = v; if (v === '') this.children = []; } });
  Object.defineProperty(el, 'src', { get() { return this._src; }, set(v) { this._src = v; } });
  if (tag === 'iframe') el.contentWindow = { postMessage() {} };
  return el;
}

/* Every pending timeout, fired by the test. */
function makeTimers() {
  let id = 0;
  const pending = new Map();
  return {
    pending,
    setTimeout(fn, ms) { pending.set(++id, { fn, ms }); return id; },
    clearTimeout(t) { pending.delete(t); },
    list() { return [...pending.entries()].map(([tid, t]) => ({ id: tid, ms: t.ms })); },
    fire(tid) { const t = pending.get(tid); if (!t) throw new Error('no timer ' + tid); pending.delete(tid); t.fn(); },
    fireMs(ms) { const hit = [...pending.entries()].filter(([, t]) => t.ms === ms); assert.ok(hit.length, `a ${ms} ms timer is pending (have ${JSON.stringify([...pending.values()].map((t) => t.ms))})`); for (const [tid] of hit) this.fire(tid); },
  };
}

function load(opts = {}) {
  const timers = makeTimers();
  const avLog = [];
  let avOpen = 0;
  const sandbox = {
    console: { log() {}, warn() {}, error() {} }, Date, JSON, Math, isFinite, Promise, Intl,
    setTimeout: (fn, ms) => timers.setTimeout(fn, ms), clearTimeout: (t) => timers.clearTimeout(t),
    setInterval: () => 0, clearInterval() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'en' },
    addEventListener() {}, removeEventListener() {},
    innerWidth: 1920, innerHeight: 1080,
  };
  const avObj = makeEl('object');
  sandbox.document = {
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => (id === 'avPlayer' ? avObj : null),
    querySelector: () => null, body: makeEl('body'),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  if (opts.avplay) {
    sandbox.webapis = { avplay: {
      open(url) { avOpen++; avLog.push('open ' + url); assert.ok(avOpen <= 1, 'never two AVPlay sessions at once'); },
      close() { if (avOpen > 0) avOpen--; avLog.push('close'); },
      stop() { avLog.push('stop'); },
      setDisplayRect() {}, setDisplayMethod() {}, setDisplayRotation() {},
      setListener(l) { sandbox.__avListener = l; },
      prepareAsync(ok) { ok(); }, play() { avLog.push('play'); }, seekTo() {}, pause() {},
    } };
  }
  vm.createContext(sandbox);
  for (const f of ['schedule-eval.js', 'play-order.js', 'bundle-skip.js', 'player.js', 'campaign.js']) {
    vm.runInContext(read(f), sandbox, { filename: f });
  }
  const stage = makeEl('div');
  const player = new sandbox.PlaylistPlayer(stage, () => 'http://server', () => 'dev1');
  const zones = new sandbox.ZoneRenderer(stage, () => 'http://server', () => 'dev1');
  const playerEvents = [];
  player.onPlayEvent = (p) => playerEvents.push(p);
  const events = [];
  const cp = new sandbox.CampaignPlayer({
    player, zones, getDeviceId: () => 'dev1', emit: (p) => events.push(p),
    allows: opts.allows,
  });
  if (opts.orientation) player.setOrientation(opts.orientation);
  return { sb: sandbox, timers, stage, player, zones, cp, events, playerEvents, avLog, avObj, get avOpen() { return avOpen; } };
}

const img = (id, over = {}) => Object.assign({ content_id: id, mime_type: 'image/jpeg', filename: id + '.jpg', duration_sec: 5 }, over);
const vid = (id, over = {}) => Object.assign({ content_id: id, mime_type: 'video/mp4', filename: id + '.mp4', duration_sec: 20 }, over);
const LAYOUT_A = { id: 'LA', name: 'Lunch board', zones: [
  { id: 'za1', x_percent: 0, y_percent: 0, width_percent: 60, height_percent: 100, z_index: 0, fit_mode: 'cover' },
  { id: 'za2', x_percent: 60, y_percent: 0, width_percent: 40, height_percent: 100, z_index: 1, fit_mode: 'contain' },
] };
const LAYOUT_B = { id: 'LB', name: 'Events', zones: [
  { id: 'zb1', x_percent: 0, y_percent: 0, width_percent: 100, height_percent: 100, z_index: 0 },
] };
const layoutStep = (layout, zones, over = {}) => Object.assign({ type: 'layout', layout_id: layout.id, layout, duration_sec: 30, zones }, over);
const itemStep = (item) => ({ type: 'item', item });

function campaignPayload(steps, over = {}) {
  return Object.assign({ assignments: [img('fallback')], campaign: { v: 1, steps } }, over);
}
function threeSteps() {
  return [
    layoutStep(LAYOUT_A, { za1: [img('a1'), img('a2')], za2: [img('a3', { file_url: '/signed?x=1' })] }),
    itemStep(vid('promo')),
    layoutStep(LAYOUT_B, { zb1: [img('b1')] }, { duration_sec: 20 }),
  ];
}
const zoneDivs = (stage) => stage.children.filter((c) => c.tag === 'div');
const imgSrcs = (el) => el.querySelectorAll('img').map((i) => i.src);

// ------------------------------------------------------------------ parse

test('parse: layout and item steps, zone items carry their zone, durations clamped to 1..43200 s', () => {
  const { sb } = load();
  const c = sb.StCampaign.parse(campaignPayload([
    layoutStep(LAYOUT_A, { za1: [img('a1')], za2: [img('a3')], gone: [img('x')] }, { duration_sec: 0.2 }),
    itemStep(img('full', { duration_sec: 999999 })),
    itemStep(img('nodur', { duration_sec: undefined })),
    { type: 'layout', layout_id: 'broken' },              // no layout: skipped
    { type: 'item' },                                     // no item: skipped
    null, 'junk',
  ]));
  assert.equal(c.steps.length, 3);
  const l = c.steps[0];
  assert.equal(l.type, 'layout');
  assert.equal(l.layoutId, 'LA');
  assert.equal(l.name, 'Lunch board');
  assert.equal(l.durationMs, 1000, 'clamped up to 1 s');
  assert.deepEqual(plain(l.assignments.map((a) => [a.content_id, a.zone_id])), [['a1', 'za1'], ['a3', 'za2']], 'only zones of the layout, in its zone order');
  assert.equal(c.steps[1].durationMs, 43200 * 1000, 'clamped down to 12 h');
  assert.equal(c.steps[2].durationMs, 10000, 'no duration: 10 s');
  assert.equal(l.empty, false);
});

test('parse: nothing for no campaign, an empty one, a wall or a synced group', () => {
  const { sb } = load();
  const P = sb.StCampaign.parse;
  assert.equal(P({ assignments: [] }), null);
  assert.equal(P({ campaign: null }), null);
  assert.equal(P({ campaign: { v: 1, steps: [] } }), null);
  assert.equal(P(campaignPayload(threeSteps(), { wall_config: { wall_id: 'w' } })), null);
  assert.equal(P(campaignPayload(threeSteps(), { group_sync: { group_id: 'g' } })), null);
  assert.equal(P(campaignPayload([{ type: 'layout' }, { type: 'item' }])), null, 'nothing playable');
  // An `empty` layout step, or one whose zones hold nothing, parses but never plays.
  const c = P(campaignPayload([layoutStep(LAYOUT_A, {}, { empty: true }), layoutStep(LAYOUT_B, { zb1: [] })]));
  assert.equal(c.steps.length, 2);
  assert.ok(c.steps.every((s) => s.empty));
});

test('signature ignores signed file URLs and data-source bags; a real change differs', () => {
  const { sb } = load();
  const a = sb.StCampaign.parse(campaignPayload(threeSteps()));
  const steps = threeSteps();
  steps[0].zones.za2[0].file_url = '/signed?x=2';
  steps[0]._ds = { temp: 21 };
  assert.equal(sb.StCampaign.parse(campaignPayload(steps)).sig, a.sig);
  steps[2].duration_sec = 25;
  assert.notEqual(sb.StCampaign.parse(campaignPayload(steps)).sig, a.sig);
});

// ------------------------------------------------------------------ step selection

test('nextAllowed: order, wrap, and skipping steps that may not play now', () => {
  const { sb } = load();
  const steps = [{ type: 'item', item: {}, gate: { k: 0 } }, { type: 'item', item: {}, gate: { k: 1 } }, { type: 'layout', empty: true, gate: { k: 2 } }, { type: 'item', item: {}, gate: { k: 3 } }];
  const all = () => true;
  assert.equal(sb.StCampaign.nextAllowed(steps, 0, all), 0);
  assert.equal(sb.StCampaign.nextAllowed(steps, 2, all), 3, 'the empty layout step is skipped');
  assert.equal(sb.StCampaign.nextAllowed(steps, 4, all), 0, 'wraps');
  const not1 = (g) => g.k !== 1;
  assert.equal(sb.StCampaign.nextAllowed(steps, 1, not1), 3);
  const only1 = (g) => g.k === 1;
  assert.equal(sb.StCampaign.nextAllowed(steps, 3, only1), 1, 'wraps to the one allowed');
  assert.equal(sb.StCampaign.nextAllowed(steps, 0, () => false), -1);
  assert.equal(sb.StCampaign.nextAllowed(steps, 0, () => { throw new Error('x'); }), 0, 'a gate that throws fails open');
});

test('the default gate is the schedule evaluator: enabled 0, a past play window and a daypart are skipped', () => {
  const { sb } = load();
  const cp = new sb.CampaignPlayer({});
  assert.equal(cp.allows({}), true);
  assert.equal(cp.allows({ enabled: 0 }), false);
  assert.equal(cp.allows({ play_until: '2000-01-01T00:00' }), false);
  const today = new Date().getDay();
  assert.equal(cp.allows({ schedules: [{ days: [(today + 3) % 7], start: '00:00', end: '24:00' }] }), false);
});

// ------------------------------------------------------------------ driving the stage

test('a layout step draws its zones with their own items; then the item step; then the next layout; then it loops', () => {
  const h = load();
  const c = h.sb.StCampaign.parse(campaignPayload(threeSteps()));
  assert.equal(h.cp.adopt(c), true);
  assert.equal(h.cp.currentIndex(), 0);
  let divs = zoneDivs(h.stage);
  assert.equal(divs.length, 2);
  assert.deepEqual(divs.map((d) => [d.style.left, d.style.width]), [['0%', '60%'], ['60%', '40%']]);
  assert.deepEqual(imgSrcs(divs[0]), ['http://server/api/content/a1/file']);
  assert.deepEqual(imgSrcs(divs[1]), ['http://server/api/content/a3/file']);
  // Each zone loops on its own: zone 1 (two items) has its own timer, the step has a 30 s one.
  assert.ok(h.timers.list().some((t) => t.ms === 30000), 'the step timer');
  h.timers.fireMs(5000);   // zone 1 advances, zone 2 (one item) never does
  assert.deepEqual(imgSrcs(zoneDivs(h.stage)[0]), ['http://server/api/content/a2/file']);

  h.timers.fireMs(30000);  // step 2: the full-screen video
  assert.equal(h.cp.currentIndex(), 1);
  assert.equal(h.zones.active(), false, 'the zones gave the stage up');
  const v = h.stage.querySelector('video');
  assert.ok(v, 'the clip is full screen');
  assert.equal(v.loop, false, 'a step clip plays once');
  assert.equal(h.stage.children.filter((c2) => c2.tag === 'div').length, 0);

  v.onended();             // a clip plays to its end
  assert.equal(h.cp.currentIndex(), 2);
  assert.deepEqual(zoneDivs(h.stage).map((d) => d.style.width), ['100%']);
  assert.deepEqual(imgSrcs(zoneDivs(h.stage)[0]), ['http://server/api/content/b1/file']);
  assert.ok(h.timers.list().some((t) => t.ms === 20000));

  h.timers.fireMs(20000);  // wraps to step 1
  assert.equal(h.cp.currentIndex(), 0);
  assert.equal(zoneDivs(h.stage).length, 2);
});

test('a full-screen video step waits for its end: the step timer is only a long safety net', () => {
  const h = load();
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload([itemStep(vid('promo', { duration_sec: 20 })), itemStep(img('after'))])));
  assert.equal(h.cp.currentIndex(), 0);
  const ms = h.timers.list().map((t) => t.ms);
  assert.ok(ms.includes(300000), 'campaign safety max(3x, 5 min): ' + ms);
  assert.ok(!ms.includes(20000), 'no cut at its duration');
  h.stage.querySelector('video').onended();
  assert.equal(h.cp.currentIndex(), 1);
  assert.deepEqual(imgSrcs(h.stage), ['http://server/api/content/after/file']);
});

test('a full-screen image step lasts its duration, and the same item again is a new play', () => {
  const h = load();
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload([itemStep(img('only', { duration_sec: 2 }))])));
  assert.deepEqual(imgSrcs(h.stage), ['http://server/api/content/only/file']);
  assert.equal(h.playerEvents.filter((e) => e.event === 'play_start').length, 1);
  h.timers.fireMs(2000);   // the campaign's timer (the player's own dwell has a 3 s floor)
  assert.equal(h.cp.currentIndex(), 0, 'one step: loops on itself');
  assert.deepEqual(h.playerEvents.map((e) => e.event), ['play_start', 'play_end', 'play_start']);
  assert.equal(h.playerEvents[0].content_id, 'only');
});

test('a step that may not play now is skipped, wrapping', () => {
  const blocked = new Set(['LA']);
  const h = load({ allows: (g) => !blocked.has(g.layout_id) });
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload(threeSteps())));
  assert.equal(h.cp.currentIndex(), 1, 'layout A is outside its daypart: straight to the video');
  h.stage.querySelector('video').onended();
  assert.equal(h.cp.currentIndex(), 2);
  h.timers.fireMs(20000);
  assert.equal(h.cp.currentIndex(), 1, 'wraps past the blocked first step');
});

test('nothing allowed: the idle screen, and a look again in 30 s', () => {
  let open = false;
  const h = load({ allows: () => open });
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload(threeSteps())));
  assert.equal(h.cp.currentIndex(), -1);
  assert.match(h.stage.innerHTML, /nothing|scheduled|Nothing/i, 'the nothing-scheduled card');
  assert.equal(h.zones.active(), false);
  assert.deepEqual(h.timers.list().map((t) => t.ms), [30000]);
  h.timers.fireMs(30000);  // still nothing: the card stays, another look is armed
  assert.deepEqual(h.timers.list().map((t) => t.ms), [30000]);
  open = true;
  h.timers.fireMs(30000);
  assert.equal(h.cp.currentIndex(), 0);
  assert.equal(zoneDivs(h.stage).length, 2);
});

test('nothing allowed with a default image: the default image is the idle screen', () => {
  const h = load({ allows: () => false });
  h.player.defaultContent = img('standby');
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload(threeSteps())));
  assert.deepEqual(imgSrcs(h.stage), ['http://server/api/content/standby/file']);
});

test('#1094: the same layout with the same zones next keeps the running zones; only the step timer and layout log restart', () => {
  const h = load();
  const same = () => layoutStep(LAYOUT_A, { za1: [img('a1'), img('a2')], za2: [img('a3')] }, { duration_sec: 10 });
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload([same(), same()])));
  const before = zoneDivs(h.stage);
  h.timers.fireMs(5000);   // zone 1 moves to its second item
  assert.deepEqual(imgSrcs(before[0]), ['http://server/api/content/a2/file']);
  const zoneTimer = h.timers.list().find((t) => t.ms === 5000);
  h.timers.fireMs(10000);  // next step: the same layout and zones
  assert.equal(h.cp.currentIndex(), 1);
  const after = zoneDivs(h.stage);
  assert.equal(after[0], before[0], 'the same zone elements stay on the stage');
  assert.deepEqual(imgSrcs(after[0]), ['http://server/api/content/a2/file'], 'zone 1 carries on, not back to its first item');
  assert.ok(h.timers.pending.has(zoneTimer.id), "the zone's own timer is untouched");
  assert.equal(h.events.filter((e) => e.event === 'layout_start').length, 2, 'a layout_start per step');
  // A one-step campaign is the same case.
  const g = load();
  g.cp.adopt(g.sb.StCampaign.parse(campaignPayload([same()])));
  const z0 = zoneDivs(g.stage)[0];
  g.timers.fireMs(10000);
  assert.equal(zoneDivs(g.stage)[0], z0);
});

test('a different layout (or different zone items) next rebuilds the stage', () => {
  const h = load();
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload([
    layoutStep(LAYOUT_A, { za1: [img('a1')] }, { duration_sec: 10 }),
    layoutStep(LAYOUT_A, { za1: [img('other')] }, { duration_sec: 10 }),
  ])));
  const z0 = zoneDivs(h.stage)[0];
  h.timers.fireMs(10000);
  assert.notEqual(zoneDivs(h.stage)[0], z0);
  assert.deepEqual(imgSrcs(zoneDivs(h.stage)[0]), ['http://server/api/content/other/file']);
});

// ------------------------------------------------------------------ proof of play

test('proof of play: layout_start per layout step, zone plays carry zone_id and layout_id, full-screen items go through the player', () => {
  const h = load();
  const steps = threeSteps();
  steps[0].zones.za2[0].log_play = 0;           // left out of proof of play
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload(steps)));
  assert.deepEqual(plain(h.events.filter((e) => e.event === 'layout_start')), [
    { device_id: 'dev1', event: 'layout_start', layout_id: 'LA', content_name: 'Lunch board', duration_sec: 30 },
  ]);
  const zonePlays = h.events.filter((e) => e.event === 'play_start');
  assert.deepEqual(plain(zonePlays), [
    { device_id: 'dev1', event: 'play_start', content_id: 'a1', widget_id: null, content_name: 'a1.jpg', duration_sec: 5, zone_id: 'za1', layout_id: 'LA' },
  ]);
  h.timers.fireMs(5000);   // zone 1's next item is a play too
  assert.deepEqual(h.events.filter((e) => e.event === 'play_start').map((e) => [e.content_id, e.zone_id, e.layout_id]), [['a1', 'za1', 'LA'], ['a2', 'za1', 'LA']]);
  h.timers.fireMs(30000);  // the full-screen video: a normal item play (offline-queued by app.js)
  assert.deepEqual(h.playerEvents.map((e) => [e.event, e.content_id]), [['play_start', 'promo']]);
  h.stage.querySelector('video').onended();
  assert.deepEqual(h.playerEvents.map((e) => [e.event, e.content_id]), [['play_start', 'promo'], ['play_end', 'promo']], 'closed when the layout takes over');
  assert.equal(h.events.filter((e) => e.event === 'layout_start').length, 2);
  assert.equal(h.events.filter((e) => e.event === 'layout_start')[1].layout_id, 'LB');
});

test('a layout step with log_play 0 records no layout_start', () => {
  const h = load();
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload([layoutStep(LAYOUT_B, { zb1: [img('b1')] }, { log_play: 0 })])));
  assert.equal(h.events.filter((e) => e.event === 'layout_start').length, 0);
});

test('an ordinary layout (no campaign) still records nothing from its zones', () => {
  const h = load();
  h.zones.render(LAYOUT_A, [Object.assign(img('a1'), { zone_id: 'za1' })]);
  assert.equal(h.events.length, 0);
  assert.equal(h.zones.onItemShow, null);
});

// ------------------------------------------------------------------ adopt / stop

test('adopting the same campaign again is a no-op; a changed one restarts at its first step', () => {
  const h = load();
  const c1 = h.sb.StCampaign.parse(campaignPayload(threeSteps()));
  h.cp.adopt(c1);
  h.timers.fireMs(30000);
  assert.equal(h.cp.currentIndex(), 1);
  const v = h.stage.querySelector('video');
  const again = threeSteps();
  again[0].zones.za2[0].file_url = '/signed?fresh';   // a refresh re-signs URLs
  assert.equal(h.cp.adopt(h.sb.StCampaign.parse(campaignPayload(again))), false);
  assert.equal(h.cp.currentIndex(), 1);
  assert.equal(h.stage.querySelector('video'), v, 'the clip keeps playing');
  const changed = threeSteps();
  changed.push(itemStep(img('new')));
  assert.equal(h.cp.adopt(h.sb.StCampaign.parse(campaignPayload(changed))), true);
  assert.equal(h.cp.currentIndex(), 0);
  assert.equal(zoneDivs(h.stage).length, 2);
});

test('stop() ends the campaign: no timer of its own fires later, the zones stop logging, the player leaves step mode', () => {
  const h = load();
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload(threeSteps())));
  h.cp.stop();
  assert.equal(h.cp.active(), false);
  assert.equal(h.zones.onItemShow, null);
  assert.equal(h.player._stepDone, null);
  // What app.js does next: the stage goes back to the playlist (here: the fallback assignments).
  h.zones.clear();
  h.player.load([img('fallback')]);
  assert.deepEqual(imgSrcs(h.stage), ['http://server/api/content/fallback/file']);
  for (const t of h.timers.list()) h.timers.fire(t.id);
  assert.equal(h.cp.currentIndex(), -1);
  assert.deepEqual(imgSrcs(h.stage), ['http://server/api/content/fallback/file']);
});

test('AVPlay (portrait clip): the full-screen step opens one session and closes it before the zones draw', () => {
  const h = load({ avplay: true, orientation: 'portrait' });
  h.cp.adopt(h.sb.StCampaign.parse(campaignPayload(threeSteps())));
  h.timers.fireMs(30000);
  assert.equal(h.avOpen, 1);
  assert.equal(h.avObj.style.display, 'block');
  assert.equal(h.stage.querySelector('video'), null, 'no HTML5 video beside it');
  h.sb.__avListener.onstreamcompleted();   // the clip ended: on to the next layout
  assert.equal(h.cp.currentIndex(), 2);
  assert.equal(h.avOpen, 0, 'closed');
  assert.equal(h.avObj.style.display, 'none');
  assert.equal(zoneDivs(h.stage).length, 1);
  // Two clip steps in a row: the second open follows a close (the harness asserts at most one open).
  const g = load({ avplay: true, orientation: 'portrait' });
  g.cp.adopt(g.sb.StCampaign.parse(campaignPayload([itemStep(vid('v1')), itemStep(vid('v2'))])));
  g.sb.__avListener.onstreamcompleted();
  assert.equal(g.cp.currentIndex(), 1);
  assert.equal(g.avOpen, 1);
  assert.deepEqual(g.avLog.filter((l) => l.startsWith('open')), ['open http://server/api/content/v1/file', 'open http://server/api/content/v2/file']);
  const second = g.avLog.indexOf('open http://server/api/content/v2/file');
  assert.equal(g.avLog[second - 1], 'close', 'the first session closed right before the second opened');
});

// ------------------------------------------------------------------ offline + wiring

test('campaign items are in the media cache list (itemsOf), and app.js sweeps them', () => {
  const { sb } = load();
  const payload = campaignPayload(threeSteps());
  const ids = plain(sb.StCampaign.itemsOf(sb.StCampaign.parse(payload)).map((i) => i.content_id).sort());
  assert.deepEqual(ids, ['a1', 'a2', 'a3', 'b1', 'promo']);
  assert.deepEqual(plain(sb.StCampaign.payloadItems(payload).map((i) => i.content_id).sort()), ids, 'from the raw payload too');
  assert.deepEqual(plain(sb.StCampaign.payloadItems(Object.assign(payload, { wall_config: {} }))), []);
  const app = fs.readFileSync(path.join(TIZEN, 'app.js'), 'utf8');
  assert.match(app, /if \(camp\) mcItems = mcItems\.concat\(StCampaign\.itemsOf\(camp\)\);/);
  // Before the slide cache is told (setItems / withMedia), so a slide in a zone is held offline too.
  assert.ok(app.indexOf('mcItems.concat(StCampaign.itemsOf(camp))') < app.indexOf('sc.setItems(mcItems)'));
});

test('an offline-plan state never carries the last live campaign over its own assignments', () => {
  const sb = { console, JSON, Date, Math };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(TIZEN, 'offline-plan.js'), 'utf8'), sb);
  vm.runInContext(read('offline-plan-tizen.js'), sb);
  const store = {};
  const now = Date.now();
  const plan = {
    protocol_version: 1, generated_at_utc_ms: now - 1000, valid_until_utc_ms: now + 86400000,
    intervals: [{ start_utc_ms: now - 1000, end_utc_ms: now + 86400000, schedule_id: 's1', playlist_id: 'p2' }],
    states: [{ schedule_id: 's1', payload: { assignments: [img('other')] } }],
  };
  store[sb.STTizenOfflinePlan.PLAN_KEY] = JSON.stringify(plan);
  const ctl = sb.STTizenOfflinePlan.create({
    plan: sb.STOfflinePlan, now: () => now,
    storage: { get: (k) => store[k] || null, set: (k, v) => { store[k] = v; }, del: (k) => { delete store[k]; } },
  });
  const base = campaignPayload(threeSteps(), { timezone: 'UTC' });
  const p = ctl.boot(base);
  assert.ok(p, 'the plan has an opinion');
  assert.equal(p.campaign, undefined);
  assert.equal(p.timezone, 'UTC', 'screen-level keys still carry over');
  assert.deepEqual(p.assignments.map((a) => a.content_id), ['other']);
});

test('capabilities: layout.campaign is declared once campaign.js is loaded, and not without it', () => {
  const run = (withCampaign) => {
    const sb = { console, JSON, Math };
    sb.window = sb;
    if (withCampaign) { sb.CampaignPlayer = function () {}; sb.StCampaign = {}; }
    vm.createContext(sb);
    vm.runInContext(read('capabilities.js'), sb);
    return sb.STCapabilities.detect();
  };
  assert.ok(run(true).includes('layout.campaign'));
  assert.ok(!run(false).includes('layout.campaign'));
  const html = fs.readFileSync(path.join(ROOT, 'tizen', 'index.html'), 'utf8');
  const at = (s) => html.indexOf('<script src="js/' + s + '"></script>');
  assert.ok(at('campaign.js') > at('player.js') && at('player.js') > 0, 'loaded after player.js (it drives ZoneRenderer / PlaylistPlayer)');
  assert.ok(at('campaign.js') < at('capabilities.js') && at('capabilities.js') < at('app.js'));
  const known = require('../lib/player-capabilities.js');
  const vocab = JSON.stringify(known);
  assert.ok(vocab.includes('layout.campaign') || fs.readFileSync(path.join(__dirname, '..', 'lib', 'player-capabilities.js'), 'utf8').includes("'layout.campaign'"));
});

test('ES5: campaign.js parses as ECMAScript 5 (Tizen 4.0)', () => {
  const acorn = require('acorn');
  assert.doesNotThrow(() => acorn.parse(read('campaign.js'), { ecmaVersion: 5 }));
});

// ------------------------------------------------------------------ app.js wiring
/*
 * The REAL tizen/js/app.js booted in a vm (the harness of tizen-offline-plan.test.js, trimmed): the
 * renderers are recording fakes, campaign.js, the media cache and capabilities.js are the shipped
 * files over an in-memory backend.
 */
function rec(name, log, over) {
  const props = {};
  return new Proxy({}, {
    get(_, k) {
      if (over && k in over) return over[k];
      if (k in props) return props[k];
      if (typeof k === 'symbol' || k === 'then') return undefined;
      return (...a) => { log.push([name, k, a]); };
    },
    set(_, k, v) { props[k] = v; return true; },
  });
}
function appEl(id) {
  const cls = new Set(['hidden']);
  return {
    id, style: {}, value: '', textContent: '', className: '', innerHTML: '', children: [],
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
    _h: {}, addEventListener(t, f) { (this._h[t] = this._h[t] || []).push(f); }, removeEventListener() {},
    click() { (this._h.click || []).forEach((f) => f({})); }, focus() {}, appendChild(c) { this.children.push(c); return c; },
    setAttribute() {}, getAttribute() { return null; }, querySelectorAll() { return []; },
  };
}
function bootApp(storage) {
  const store = new Map(Object.entries(storage || {}));
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const log = [];
  const timeouts = [];
  const sockets = [];
  const files = {};
  const els = {};
  const document = {
    getElementById: (id) => (id === 'screenOffOverlay' || id === 'infoOverlay' ? null : (els[id] = els[id] || appEl(id))),
    createElement: (t) => appEl(t), addEventListener() {}, querySelectorAll: () => [],
    body: appEl('body'), visibilityState: 'visible', hidden: false,
  };
  function PlaylistPlayer() { return rec('player', log, { park: () => false }); }
  function ZoneRenderer() { return rec('zones', log, { active: () => false }); }
  function WallZoneRenderer() { return rec('wallzones', log); }
  WallZoneRenderer.wanted = () => false;
  function WallController() { return rec('wall', log, { active: () => false }); }
  function GroupSyncController() { return rec('group', log); }
  function PipOverlay() { return rec('pip', log); }
  function OfflinePlayQueue() { return rec('plays', log, { size: () => 0, restore() {} }); }
  function io() {
    const handlers = {};
    const s = { connected: false, handlers, emitted: [], on(e, f) { handlers[e] = f; }, onAny() {}, io: { on() {} }, emit(e, d) { s.emitted.push([e, d]); }, disconnect() { s.connected = false; } };
    sockets.push(s);
    return s;
  }
  const sandbox = {
    console: { log() {}, warn() {}, error() {} }, Date, JSON, Math, Promise, Object, Array, String, Number, Error, Uint8Array, Intl,
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
    clearTimeout: (t) => { if (timeouts[t - 1]) timeouts[t - 1].fn = null; },
    setInterval: () => 0, clearInterval() {},
    localStorage, document, navigator: { onLine: true, language: 'en' }, location: { reload() {} },
    PlaylistPlayer, ZoneRenderer, WallZoneRenderer, WallController, GroupSyncController, PipOverlay, OfflinePlayQueue, io,
    XMLHttpRequest: function () {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = () => {};
  vm.createContext(sandbox);
  for (const f of ['schedule-eval.js', 'video-plan.js', 'media-cache.js', 'offline-plan.js', 'offline-plan-tizen.js', 'campaign.js', 'capabilities.js', 'app.js']) {
    if (f === 'app.js') {
      sandbox.MediaCache.create = () => new sandbox.MediaCache({
        available: () => true,
        loadIndex: () => { try { return JSON.parse(localStorage.getItem('st_media_index') || '{}'); } catch (e) { return {}; } },
        saveIndex: (i) => localStorage.setItem('st_media_index', JSON.stringify(i)),
        httpRange: () => ({ status: 200, total: 3, body: [1, 2, 3], validator: '"e"' }),
        appendPart: (id, body) => { files[id] = body.length; return body.length; },
        promotePart: (id) => ({ path: id, uri: 'file://' + id }),
        remove: (id) => { delete files[id]; },
      });
    }
    vm.runInContext(read(f), sandbox, { filename: f });
  }
  const h = {
    log, files, store, timeouts,
    get socket() { return sockets[sockets.length - 1]; },
    connect(payload) {
      const s = h.socket;
      s.connected = true;
      s.handlers.connect();
      s.handlers['device:registered']({ device_id: 'dev1', device_token: 'tok1', status: 'online' });
      if (payload) s.handlers['device:playlist-update'](payload);
    },
    live(payload) { h.socket.handlers['device:playlist-update'](payload); },
    calls(name, k) { return log.filter((e) => e[0] === name && e[1] === k).map((e) => e[2]); },
    declared() { const reg = h.socket.emitted.filter((e) => e[0] === 'device:register').pop(); return reg && reg[1].capabilities; },
    plays() { return h.socket.emitted.filter((e) => e[0] === 'device:play-event').map((e) => e[1]); },
    async sweep() {
      for (let round = 0; round < 3; round++) {
        for (const t of timeouts.filter((x) => x.fn && x.ms === 2000)) { const fn = t.fn; t.fn = null; fn(); }
        for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      }
    },
    fire(ms) { const due = timeouts.filter((t) => t.fn && t.ms === ms); assert.ok(due.length, `a ${ms} ms timer is pending`); for (const t of due) { const fn = t.fn; t.fn = null; fn(); } },
  };
  return h;
}
const PAIRED = { st_server_url: 'https://cms.example', st_device_id: 'dev1', st_device_token: 'tok1' };
const withRev = (steps) => JSON.parse(JSON.stringify(steps), (k, v) => (v && typeof v === 'object' && v.content_id ? Object.assign(v, { content_rev: 1 }) : v));

test('app.js: declares layout.campaign, plays the campaign (not the fallback) and caches every campaign item', async () => {
  const h = bootApp(PAIRED);
  h.connect(campaignPayload(withRev(threeSteps()), { timezone: 'UTC' }));
  assert.ok(h.declared().includes('layout.campaign'));
  const renders = h.calls('zones', 'render');
  assert.equal(renders.length, 1, 'layout A drawn by the zone renderer');
  assert.deepEqual(plain(renders[0][1].map((a) => [a.content_id, a.zone_id])), [['a1', 'za1'], ['a2', 'za1'], ['a3', 'za2']]);
  assert.equal(h.calls('player', 'load').length, 0, 'the fallback assignments are not played');
  assert.deepEqual(plain(h.plays().filter((p) => p.event === 'layout_start').map((p) => p.layout_id)), ['LA'], 'layout_start sent live');
  await h.sweep();
  for (const id of ['fallback', 'a1', 'a2', 'a3', 'b1', 'promo']) assert.ok(h.files[id], `${id} cached for offline play`);
  // The same campaign again (a refresh, the heartbeat re-register): nothing restarts.
  h.live(campaignPayload(withRev(threeSteps()), { timezone: 'UTC' }));
  assert.equal(h.calls('zones', 'render').length, 1);
  // The step timer moves it on: the full-screen video plays through the player as a step.
  h.fire(30000);
  const step = h.calls('player', 'playStep');
  assert.equal(step.length, 1);
  assert.equal(step[0][0].content_id, 'promo');
});

test('app.js: a payload without a campaign stops it and plays the assignments as before', () => {
  const h = bootApp(PAIRED);
  h.connect(campaignPayload(threeSteps()));
  h.live({ assignments: [img('plain')] });
  const loads = h.calls('player', 'load');
  assert.equal(loads.length, 1);
  assert.deepEqual(plain(loads[0][0].map((a) => a.content_id)), ['plain']);
  const renders = h.calls('zones', 'render').length;
  for (const t of h.timeouts.filter((x) => x.fn && x.ms === 30000)) { const fn = t.fn; t.fn = null; fn(); }
  assert.equal(h.calls('zones', 'render').length, renders, 'no campaign timer draws over the playlist');
  assert.equal(h.calls('player', 'playStep').length, 0);
});

test('app.js: a cold boot offline replays the cached campaign', () => {
  const h = bootApp(Object.assign({}, PAIRED, { st_payload_cache: JSON.stringify(campaignPayload(threeSteps())) }));
  assert.equal(h.calls('zones', 'render').length, 1, 'layout A drawn before the socket connects');
  assert.equal(h.calls('player', 'load').length, 0);
});

test('app.js: a wall or a synced group never runs the campaign', () => {
  const h = bootApp(PAIRED);
  h.connect(campaignPayload(threeSteps(), { group_sync: { group_id: 'g1' } }));
  assert.equal(h.calls('zones', 'render').length, 0);
  assert.equal(h.calls('player', 'load').length, 1, 'the simplified version plays');
});

// ------------------------------------------------------------------ QA pass 7 devices-p7-2
/*
 * A campaign's zone and layout rows are ENDED. campaign.js logged zones through a start-only
 * onItemShow hook, which also switched off ZoneRenderer's own end/loop logic: every zone row and
 * the layout row stayed open, and a one-item zone logged one row per step instead of per loop.
 * Zones now go through ZoneRenderer._zoneLogShow (campaignLog carries the layout), and the layout
 * row ends with layout_end when its step leaves the screen.
 */
function orderedCampaign(steps) {
  const h = load();
  const all = [];
  h.player.onPlayEvent = (p) => all.push(Object.assign({ via: 'player' }, plain(p)));
  const cp = new h.sb.CampaignPlayer({ player: h.player, zones: h.zones, getDeviceId: () => 'dev1', emit: (p) => all.push(plain(p)) });
  cp.adopt(h.sb.StCampaign.parse(campaignPayload(steps)));
  const brief = () => all.map((e) => [e.via === 'player' ? 'P' : 'C', e.event, e.content_id || e.layout_id || null, e.zone_id || null]);
  return Object.assign(h, { all, cp, brief });
}

test('p7-2: zone rows end, a one-item zone logs one row per loop, the layout row ends at the step change', () => {
  const h = orderedCampaign([
    layoutStep(LAYOUT_A, { za1: [img('a1'), img('a2')], za2: [img('a3', { duration_sec: 10 })] }, { duration_sec: 30 }),
    itemStep(img('full', { duration_sec: 10 })),
  ]);
  const starts = h.all.filter((e) => e.event === 'play_start');
  assert.deepEqual(starts.map((e) => [e.content_id, e.zone_id, e.layout_id]), [['a1', 'za1', 'LA'], ['a3', 'za2', 'LA']], 'zone starts carry zone and layout');
  assert.equal(starts[0].content_name, 'a1.jpg');
  h.timers.fireMs(5000);    // za1 moves on: a1 ends, a2 starts
  h.timers.fireMs(10000);   // za2's one item loops: its row ends and a new one starts
  const zoneEvents = h.all.filter((e) => e.zone_id === 'za2').map((e) => [e.event, e.content_id]);
  assert.deepEqual(zoneEvents, [['play_start', 'a3'], ['play_end', 'a3'], ['play_start', 'a3']], 'one closed row per loop');
  assert.ok(h.all.some((e) => e.event === 'play_end' && e.content_id === 'a1' && e.zone_id === 'za1'), 'a1 ended when a2 showed');
  h.all.length = 0;
  h.timers.fireMs(30000);   // the step changes to the full-screen item
  const b = h.brief();
  const iLayoutEnd = b.findIndex((e) => e[1] === 'layout_end');
  const iFull = b.findIndex((e) => e[0] === 'P' && e[1] === 'play_start' && e[2] === 'full');
  assert.ok(iLayoutEnd >= 0, 'layout_end sent: ' + JSON.stringify(b));
  assert.deepEqual(h.all[iLayoutEnd], { device_id: 'dev1', event: 'layout_end', layout_id: 'LA' });
  assert.ok(iFull > iLayoutEnd, 'the layout row ends before the next step starts: ' + JSON.stringify(b));
  for (const z of ['za1', 'za2']) {
    const i = b.findIndex((e) => e[1] === 'play_end' && e[3] === z);
    assert.ok(i >= 0 && i < iLayoutEnd, `zone ${z} ended first: ` + JSON.stringify(b));
  }
  assert.equal(h.zones.campaignLog, null, 'no campaign zone logging during a full-screen step');
});

test('p7-2: a step that keeps the stage ends its layout row and opens the next; stop() ends what is open', () => {
  const same = () => layoutStep(LAYOUT_A, { za1: [img('a1'), img('a2')] }, { duration_sec: 10 });
  const h = orderedCampaign([same(), same()]);
  h.all.length = 0;
  h.timers.fireMs(10000);
  assert.deepEqual(h.brief().filter((e) => e[1].indexOf('layout') === 0), [['C', 'layout_end', 'LA', null], ['C', 'layout_start', 'LA', null]], 'end, then start');
  h.all.length = 0;
  h.cp.stop();
  const b = h.brief();
  assert.deepEqual(b.filter((e) => e[1] === 'layout_end'), [['C', 'layout_end', 'LA', null]], 'stop ends the layout row');
  assert.ok(b.some((e) => e[1] === 'play_end' && e[3] === 'za1'), 'and the zone row on screen: ' + JSON.stringify(b));
  assert.equal(h.zones.campaignLog, null);
  h.all.length = 0;
  h.cp.stop();
  assert.deepEqual(h.all, [], 'a second stop sends nothing');
});

test('p7-2: a layout step with log_play 0 sends neither layout_start nor layout_end', () => {
  const h = orderedCampaign([layoutStep(LAYOUT_B, { zb1: [img('b1')] }, { log_play: 0, duration_sec: 10 }), itemStep(img('full'))]);
  h.timers.fireMs(10000);
  assert.equal(h.all.filter((e) => e.event === 'layout_start' || e.event === 'layout_end').length, 0);
});
