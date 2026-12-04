'use strict';

/*
 * #1006 idle attract loop for interactive kiosks.
 *   - the pure rules (KioskLogic.parseAttract / inQuietHours / AttractClock) against
 *     shared/kiosk-attract-vectors.json, the same file Android and the native player are held to
 *   - the save-time gate (lib/kiosk-attract.js validate, wired into POST/PUT /api/widgets)
 *   - what a screen is sent: attract_playlists, tenant-checked, only when there is one
 *   - the publish fan-out reaches screens that loop the playlist
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-attract-' + crypto.randomBytes(4).toString('hex'));
process.env.NODE_ENV = 'test';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const K = require('../lib/kiosk-logic');
const attract = require('../lib/kiosk-attract');

const V = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'shared', 'kiosk-attract-vectors.json'), 'utf8'));

// ── the pure rules ───────────────────────────────────────────────────────────────────────────

for (const c of V.parse) {
  test(`parseAttract: ${c.name}`, () => {
    assert.deepEqual(K.parseAttract(c.type, c.config), c.expect);
  });
}

for (const c of V.quiet) {
  test(`inQuietHours: ${c.name}`, () => {
    assert.equal(K.inQuietHours({ quietStart: c.start, quietEnd: c.end }, c.minute), c.expect);
  });
}

for (const c of V.clock) {
  test(`AttractClock: ${c.name}`, () => {
    const cfg = K.parseAttract('webpage', c.config);
    assert.ok(cfg, 'vector config must parse');
    const clock = new K.AttractClock(cfg, 0);
    for (const s of c.steps) {
      let got;
      if (s.op === 'reset') clock.reset(s.t);
      else if (s.op === 'touch') got = clock.touch(s.t);
      else if (s.op === 'tick') got = clock.tick(s.t, s.min, !!s.blocked);
      else throw new Error('unknown op ' + s.op);
      if ('expect' in s) assert.equal(got, s.expect, `${s.op} at ${s.t}`);
      assert.equal(clock.active, s.active, `active after ${s.op} at ${s.t}`);
    }
  });
}

test('settings off: a widget with no attract keys never starts a loop', () => {
  assert.equal(K.parseAttract('webpage', { url: 'https://k.example', interactive: true, idle_timeout_sec: 60 }), null);
});

test('the Tizen copy of kiosk-logic.js is byte-identical (it carries the attract rules too)', () => {
  const a = fs.readFileSync(path.join(__dirname, '..', 'lib', 'kiosk-logic.js'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'kiosk-logic.js'), 'utf8');
  assert.equal(a, b);
});

// ── server ───────────────────────────────────────────────────────────────────────────────────

const O = 'o-at', WS = 'ws-at', WS2 = 'ws-at-2', U = 'u-at';
const PL_BASE = 'pl-at-base', PL_LOOP = 'pl-at-loop', PL_FOREIGN = 'pl-at-foreign', PL_PLAIN = 'pl-at-plain';
const W_KIOSK = 'w-at-kiosk', W_KIOSK_FOREIGN = 'w-at-kiosk-foreign';
const D = 'd-at', D_PLAIN = 'd-at-plain', D_FOREIGN = 'd-at-foreign';
const img = (name) => ({ content_id: null, widget_id: null, filename: name, mime_type: 'image/png', filepath: name, duration_sec: 8, sort_order: 0 });
const kioskCfg = (over) => ({ url: 'https://kiosk.example', interactive: true, attract_idle_min: 3, attract_playlist_id: PL_LOOP,
  attract_quiet_start: '22:00', attract_quiet_end: '07:00', ...over });
let build;

before(() => {
  setupDeviceSocket(new Server(http.createServer()));
  build = setupDeviceSocket.buildPlaylistPayloadUnchecked;
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'at@t.local', 'x', 'user')").run(U);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(O, 'Org', U);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?), (?, ?, ?)').run(WS, O, 'WS', WS2, O, 'Other');
  const widget = db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, 'webpage', ?, ?)");
  widget.run(W_KIOSK, U, WS, 'Kiosk', JSON.stringify(kioskCfg()));
  // Written by some path that skipped validation: names a playlist of ANOTHER workspace.
  widget.run(W_KIOSK_FOREIGN, U, WS, 'Kiosk foreign', JSON.stringify(kioskCfg({ attract_playlist_id: PL_FOREIGN })));
  const kioskItem = (wid) => ({ content_id: null, widget_id: wid, widget_type: 'webpage', widget_config: JSON.stringify(kioskCfg()), duration_sec: 30, sort_order: 0 });
  const pl = db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name, status, published_snapshot) VALUES (?, ?, ?, ?, 'published', ?)");
  pl.run(PL_BASE, U, WS, 'Kiosk home', JSON.stringify([kioskItem(W_KIOSK)]));
  pl.run(PL_LOOP, U, WS, 'Memories', JSON.stringify([img('a.png'),
    { ...img('b.png'), sort_order: 1, zone_id: 'z1', play_when: { slug: 'specials', path: 'on', op: 'eq', value: true } }]));
  db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config, cached_data) VALUES ('ds-at', ?, 'specials', 'Specials', 'json_api', '{}', ?)")
    .run(WS, JSON.stringify({ on: true }));
  pl.run(PL_FOREIGN, U, WS2, 'Not yours', JSON.stringify([img('secret.png')]));
  pl.run(PL_PLAIN, U, WS, 'Plain', JSON.stringify([img('plain.png')]));
  pl.run('pl-at-fk', U, WS, 'Foreign kiosk', JSON.stringify([kioskItem(W_KIOSK_FOREIGN)]));
  // The draft rows the fan-out joins on (the snapshot above is what screens play).
  db.prepare('INSERT INTO playlist_items (playlist_id, widget_id, sort_order) VALUES (?, ?, 0), (?, ?, 0)').run(PL_BASE, W_KIOSK, 'pl-at-fk', W_KIOSK_FOREIGN);
  const dev = db.prepare("INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, playlist_id, playlist_source) VALUES (?, ?, ?, ?, ?, ?, 'device')");
  dev.run(D, U, WS, 'Kiosk', crypto.randomUUID().slice(0, 6), PL_BASE);
  dev.run(D_PLAIN, U, WS, 'Plain', crypto.randomUUID().slice(0, 6), PL_PLAIN);
  dev.run(D_FOREIGN, U, WS, 'Foreign', crypto.randomUUID().slice(0, 6), 'pl-at-fk');
});

test('validate: absent or off settings pass, and other widget types are ignored', () => {
  assert.equal(attract.validate(db, 'webpage', { url: 'https://x.example' }, WS), null);
  assert.equal(attract.validate(db, 'webpage', { attract_idle_min: 0 }, WS), null);
  assert.equal(attract.validate(db, 'clock', { attract_idle_min: 'junk' }, WS), null);
});

test('validate: a playlist of this workspace is accepted with quiet hours', () => {
  assert.equal(attract.validate(db, 'webpage', kioskCfg(), WS), null);
  assert.equal(attract.validate(db, 'webpage', kioskCfg({ attract_quiet_start: '', attract_quiet_end: '' }), WS), null);
});

test('validate: another workspace\'s playlist is refused exactly like an unknown id', () => {
  const foreign = attract.validate(db, 'webpage', kioskCfg({ attract_playlist_id: PL_FOREIGN }), WS);
  const unknown = attract.validate(db, 'webpage', kioskCfg({ attract_playlist_id: 'no-such-playlist' }), WS);
  assert.ok(foreign);
  assert.equal(foreign, unknown, 'same words: the answer must not reveal which ids exist elsewhere');
  assert.ok(attract.validate(db, 'webpage', kioskCfg(), null), 'a platform template cannot name a workspace playlist');
  assert.ok(attract.validate(db, 'webpage', kioskCfg({ attract_playlist_id: 42 }), WS));
});

test('validate: bad minutes, a missing playlist and bad or half-set quiet hours are refused', () => {
  for (const m of [-1, 1.5, 1441, 'ten', true]) {
    assert.ok(attract.validate(db, 'webpage', kioskCfg({ attract_idle_min: m }), WS), `minutes ${m}`);
  }
  assert.ok(attract.validate(db, 'webpage', kioskCfg({ attract_playlist_id: '' }), WS), 'on with no playlist');
  assert.ok(attract.validate(db, 'webpage', kioskCfg({ attract_quiet_start: '25:00' }), WS));
  assert.ok(attract.validate(db, 'webpage', kioskCfg({ attract_quiet_end: '7pm' }), WS));
  assert.ok(attract.validate(db, 'webpage', kioskCfg({ attract_quiet_end: '' }), WS), 'half-set');
});

test('the widget routes run the gate on create and update', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'widgets.js'), 'utf8');
  assert.equal((src.match(/require\('\.\.\/lib\/kiosk-attract'\)\.validate\(/g) || []).length, 2);
});

test('payload: the kiosk screen gets its attract playlist\'s items, full screen', () => {
  const p = build(D);
  assert.ok(p.attract_playlists, 'sent');
  assert.deepEqual(Object.keys(p.attract_playlists), [PL_LOOP]);
  const items = p.attract_playlists[PL_LOOP];
  assert.deepEqual(items.map((i) => i.filename), ['a.png', 'b.png']);
  assert.ok(items.every((i) => i.zone_id === null), 'zone placement means nothing in the overlay');
  // The kiosk item itself still carries its settings for the player to read.
  const k = p.assignments.find((a) => a.widget_id === W_KIOSK);
  assert.equal(K.parseAttract(k.widget_type, k.widget_config).playlistId, PL_LOOP);
});

test('payload: attract items get the same normalization as the item list (data-source bag for play_when)', () => {
  const b = build(D).attract_playlists[PL_LOOP].find((i) => i.filename === 'b.png');
  assert.deepEqual(b._ds, { on: true }, 'a play_when item in the loop needs its data, or it is judged blind');
});

test('payload: a screen without an attract loop gets no attract_playlists key at all', () => {
  assert.equal('attract_playlists' in build(D_PLAIN), false);
});

test('payload: another workspace\'s playlist is never resolved, even if a config names it', () => {
  const p = build(D_FOREIGN);
  assert.equal('attract_playlists' in p, false);
  assert.ok(!JSON.stringify(p).includes('secret.png'));
});

test('payload: an interactive page inside the attract playlist is dropped (a loop cannot hold itself)', () => {
  const r = attract.resolve(db, [{ widget_id: W_KIOSK, widget_type: 'webpage', widget_config: kioskCfg({ attract_playlist_id: PL_BASE }) }], D);
  assert.deepEqual(r, {}, 'PL_BASE holds only the kiosk page, so nothing is left to loop');
});

test('fan-out: publishing the attract playlist reaches the screens that loop it', () => {
  const { devicesPlayingWidget, devicesResolvingItem } = require('../lib/devices-playing');
  assert.deepEqual(attract.devicesForAttractPlaylist(db, PL_LOOP, devicesPlayingWidget), [D]);
  assert.deepEqual(attract.devicesForAttractPlaylist(db, PL_FOREIGN, devicesResolvingItem.bind(null, 'widget_id')), [],
    'a widget naming another workspace\'s playlist does not tie that playlist to this screen');
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'playlists.js'), 'utf8');
  assert.match(src, /kiosk-attract'\)\.devicesForAttractPlaylist\(db, playlistId/);
});

// ── web player wiring ────────────────────────────────────────────────────────────────────────

const PLAYER = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');
const LEGACY = fs.readFileSync(path.join(__dirname, '..', 'player', 'legacy.html'), 'utf8');
const between = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));

test('web player: the #473 hold and release still run, with the attract clock fed first', () => {
  assert.match(PLAYER, /hold: \(\) => \{ attractNoteTouch\(\); kioskHold\(\); \},/);
  assert.match(PLAYER, /release: \(\) => \{ attractNoteTouch\(\); kioskRelease\(\); \},/);
  // kioskHold / kioskRelease themselves are untouched by this feature.
  assert.doesNotMatch(between(PLAYER, 'function kioskHold()', 'function kioskEndHold('), /attract/);
  assert.doesNotMatch(between(PLAYER, 'function kioskRelease()', 'function kioskSkip()'), /attract/);
});

test('web player: the loop never starts during a session, and covers the page while it runs', () => {
  const tick = between(PLAYER, 'function attractTick()', 'function attractStart(');
  assert.match(tick, /const blocked = !!kioskHeld \|\| kioskPrivacy\(\);/);
  assert.match(tick, /kiosk\.isShowingItem\(kioskKeyOf\(item\)\)/, 'the clock only runs while the kiosk home is on screen');
  assert.match(between(PLAYER, 'function kioskCovered()', 'function kioskResume()'), /if \(attractOn\) return true;/);
  assert.match(between(PLAYER, 'function nextItem()', 'deferredRotation'), /attractOn\) return;/);
  assert.match(between(PLAYER, 'function kioskYield(', 'function kioskCovered()'), /attractEnd\(why, 'advance'\)/,
    'a trigger, the status card or screen-off ends the loop');
});

test('web player: attract playlists are cached for offline and pinned with trigger media', () => {
  assert.match(PLAYER, /let attractPlaylists = loadAttractCache\(\);/);
  assert.match(between(PLAYER, 'function handlePlaylistUpdate', "console.log('Playlist changed, updating')"),
    /data\.attract_playlists[\s\S]*saveAttractCache\(nextAttract\);\s*triggersRepin = true;/);
  assert.ok(PLAYER.indexOf('let attractPlaylists') < PLAYER.indexOf('// ==================== Boot'),
    'seeded above Boot (the 1.9.32 TDZ brick)');
  assert.ok(PLAYER.indexOf('let attractOn') < PLAYER.indexOf('// ==================== Boot'));
});

test('web player: legacy.html carries the same attract loop', () => {
  for (const needle of ['attractShieldUp', 'rd_attract_cache', 'attract_playlists', 'pinExtras']) {
    assert.ok(LEGACY.includes(needle), needle);
  }
});

test('web player: the waking touch is swallowed, wakes once, and the shield outlives the gesture', () => {
  const src = between(PLAYER, 'function attractShieldUp()', '// The BrightSign host');
  const timers = [];
  const listeners = {};
  let appended = null, removed = false;
  const fakeEl = { style: {}, id: '', addEventListener: (t, fn) => { listeners[t] = fn; }, remove: () => { removed = true; } };
  const docListeners = {};
  const doc = {
    createElement: () => fakeEl, body: { appendChild: (e) => { appended = e; } },
    addEventListener: (t, fn, cap) => { assert.equal(cap, true, 'key listeners run in the capture phase'); docListeners[t] = fn; },
    removeEventListener: (t, fn) => { if (docListeners[t] === fn) delete docListeners[t]; },
  };
  let ends = 0;
  // eslint-disable-next-line no-new-func
  const make = new Function('document', 'window', 'setTimeout', 'clearTimeout', 'state', `
    let attractShield = null, attractShieldTimer = null;
    let attractOn = true;
    const attractClock = { touch: () => 'wake' };
    function attractEnd(why, then) { state.end(why, then); attractOn = false; }
    ${src}
    return attractShieldUp;
  `);
  const up = make(doc, { KioskLogic: K }, (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, () => {}, {
    end: (why, then) => { ends++; assert.equal(why, 'touched'); assert.equal(then, 'resume'); },
  });
  up();
  assert.equal(appended, fakeEl);
  assert.match(fakeEl.style.cssText, /z-index:2147483000/);
  let prevented = 0, stopped = 0;
  const ev = () => ({ preventDefault: () => { prevented++; }, stopPropagation: () => { stopped++; } });
  for (const t of ['pointerdown', 'touchstart', 'pointerup', 'touchend', 'click']) listeners[t](ev());
  assert.equal(ends, 1, 'one gesture wakes the screen once');
  assert.equal(prevented, 5);
  assert.equal(stopped, 5, 'nothing of the gesture reaches the kiosk page underneath');
  assert.equal(removed, false, 'still up while the gesture lasts');
  const last = timers[timers.length - 1];
  assert.equal(last.ms, K.ATTRACT_WAKE_SHIELD_MS);
  last.fn();
  assert.equal(removed, true, 'gone a moment after the last input');
  assert.deepEqual(Object.keys(docListeners), [], 'the key listeners go with the shield');
});

test('web player: a remote key wakes the loop too, is swallowed; Escape ends it for the PIN; the PIN prompt keeps its keys', () => {
  const src = between(PLAYER, 'function attractShieldUp()', '// The BrightSign host');
  const run = ({ pinOpen = false } = {}) => {
    const timers = [];
    const docListeners = {};
    let removed = false;
    const fakeEl = { style: {}, id: '', addEventListener: () => {}, remove: () => { removed = true; } };
    const doc = {
      createElement: () => fakeEl, body: { appendChild: () => {} },
      addEventListener: (t, fn) => { docListeners[t] = fn; },
      removeEventListener: (t, fn) => { if (docListeners[t] === fn) delete docListeners[t]; },
    };
    const ends = [];
    // eslint-disable-next-line no-new-func
    const make = new Function('document', 'window', 'setTimeout', 'clearTimeout', 'state', `
      let attractShield = null, attractShieldTimer = null;
      let attractOn = true;
      let pinPromptOpen = ${pinOpen};
      const attractClock = { touch: () => 'wake' };
      function attractNoteTouch() { state.noted++; }
      function attractEnd(why, then) {
        if (!attractOn) return;
        state.end(why, then); attractOn = false;
        if (why !== 'touched') attractShieldDown();
      }
      ${src}
      return { up: attractShieldUp, hostKey: attractHostKey, on: () => attractOn };
    `);
    const state = { noted: 0, end: (why) => ends.push(why) };
    const s = make(doc, { KioskLogic: K }, (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, () => {}, state);
    s.up();
    let stopped = 0;
    const key = (k) => ({ key: k, preventDefault() {}, stopPropagation() { stopped++; } });
    return { s, docListeners, ends, timers, key, stopped: () => stopped, removed: () => removed, state };
  };

  // A remote key wakes once; its keydown and keyup are both swallowed; listeners go with the shield.
  let r = run();
  r.docListeners.keydown(r.key('ArrowDown'));
  r.docListeners.keyup(r.key('ArrowDown'));
  assert.deepEqual(r.ends, ['touched']);
  assert.equal(r.stopped(), 2, 'neither the keydown nor its keyup reaches the kiosk page');
  r.timers[r.timers.length - 1].fn();
  assert.equal(r.removed(), true);
  assert.deepEqual(Object.keys(r.docListeners), []);

  // Escape is not swallowed: it ends the loop at once (shield down) so the PIN prompt can show.
  r = run();
  r.docListeners.keydown(r.key('Escape'));
  assert.deepEqual(r.ends, ['settings key']);
  assert.equal(r.stopped(), 0, 'Escape goes on to the PIN prompt');
  assert.equal(r.removed(), true, 'the shield is down at once, not after the wake delay');

  // While the PIN prompt is open its digits and Enter are its own.
  r = run({ pinOpen: true });
  r.docListeners.keydown(r.key('1'));
  assert.equal(r.stopped(), 0);
  assert.deepEqual(r.ends, []);

  // A key forwarded by a shell (host:key, webOS) wakes the loop the same way; Escape ends it.
  r = run();
  r.s.hostKey('Enter');
  assert.deepEqual(r.ends, ['touched']);
  assert.equal(r.timers[r.timers.length - 1].ms, K.ATTRACT_WAKE_SHIELD_MS);
  r.s.hostKey('ArrowUp');
  assert.equal(r.state.noted, 1, 'outside the loop a forwarded key only restarts the idle clock');
  r = run();
  r.s.hostKey('Escape');
  assert.deepEqual(r.ends, ['settings key']);
});

test('webOS shell forwards remote keys to the player (focus stays on the shell document)', () => {
  const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'webos', 'js', 'app.js'), 'utf8');
  assert.match(APP, /post\(\{ type: 'host:key', key: String\(ev\.key \|\| ''\), keyCode: ev\.keyCode \| 0 \}\)/);
  assert.match(PLAYER, /d\.type === 'host:key' && typeof d\.key === 'string'[\s\S]{0,300}attractHostKey\(d\.key\)/);
});

test('web player: legacy.html carries the key wake too', () => {
  assert.ok(LEGACY.includes('swallowKey'), 'legacy.html was rebuilt from index.html');
});

/*
 * Review finding: the player called ScheduleEval.localParts, which does not exist (the export is
 * _localParts), so quiet hours silently used the device clock. A UTC-clock panel in Chicago was six
 * hours off. This runs the player's own function, from both index.html and legacy.html, with the
 * real ScheduleEval and a zone fourteen hours from UTC.
 */
for (const [label, src] of [['index.html', PLAYER], ['legacy.html', LEGACY]]) {
  test(`web player (${label}): quiet hours use the screen's time zone, not the device clock`, () => {
    const SE = require('../lib/schedule-eval');
    const fnSrc = between(src, 'function attractMinuteNow()', 'function attractLog(');
    assert.ok(fnSrc.length > 0, 'attractMinuteNow is in the player');
    const zone = 'Pacific/Kiritimati';
    // eslint-disable-next-line no-new-func
    const minuteNow = new Function('window', 'ScheduleEval', 'playerTimezone', `${fnSrc}; return attractMinuteNow;`)(
      { ScheduleEval: SE }, SE, zone);
    const want = SE._localParts(Date.now(), zone).min;
    const got = minuteNow();
    assert.ok(Math.abs(got - want) <= 1, `got ${got}, the zone says ${want}`);
    const d = new Date();
    const host = d.getHours() * 60 + d.getMinutes();
    if (Math.abs(host - want) > 1) assert.ok(Math.abs(got - host) > 1, 'it must not be the host clock');
  });
}

test('web player: a campaign taking the stage ends a running attract loop', () => {
  assert.match(PLAYER, /if \(adoptCampaign\(data\)\) \{\s*\/\/[^\n]*\n\s*try \{ attractEnd\('campaign started', 'none'\); \} catch \(e\) \{\}\s*return;/);
});

test('fan-out: an item inside an attract playlist reaches the kiosk screens, and nothing runs when no loop is on', () => {
  assert.equal(attract.anyAttractOn(db), true);
  assert.deepEqual(attract.kioskWidgetsLoopingItem(db, 'widget_id', 'no-such-widget'), []);
  // A widget item placed in the loop playlist's draft rows.
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES ('w-at-clock', ?, ?, 'clock', 'Clock', '{}')").run(U, WS);
  db.prepare('INSERT INTO playlist_items (playlist_id, widget_id, sort_order) VALUES (?, ?, 5)').run(PL_LOOP, 'w-at-clock');
  assert.deepEqual(attract.kioskWidgetsLoopingItem(db, 'widget_id', 'w-at-clock'), [W_KIOSK]);
  assert.deepEqual(require('../lib/devices-playing').devicesPlayingWidget('w-at-clock'), [D]);
  // Off everywhere: the one cheap query answers and no join runs.
  const saved = db.prepare("SELECT id, config FROM widgets WHERE widget_type = 'webpage'").all();
  try {
    db.prepare("UPDATE widgets SET config = json_set(config, '$.attract_idle_min', 0) WHERE widget_type = 'webpage'").run();
    assert.equal(attract.anyAttractOn(db), false);
    assert.deepEqual(attract.kioskWidgetsLoopingItem(db, 'widget_id', 'w-at-clock'), []);
  } finally {
    for (const w of saved) db.prepare('UPDATE widgets SET config = ? WHERE id = ?').run(w.config, w.id);
  }
});

test('delete: the widgets naming a playlist as their attract playlist are found (the DELETE route refuses on them)', () => {
  assert.deepEqual(attract.widgetsNamingAttractPlaylist(db, PL_LOOP).map((w) => w.id), [W_KIOSK]);
  assert.deepEqual(attract.widgetsNamingAttractPlaylist(db, PL_FOREIGN), [], 'only widgets of the playlist\'s own workspace');
  const del = between(fs.readFileSync(path.join(__dirname, '..', 'routes', 'playlists.js'), 'utf8'),
    "router.delete('/:id', requirePlaylistWrite", "db.prepare('DELETE FROM playlists WHERE id = ?')");
  assert.match(del, /widgetsNamingAttractPlaylist\(db, req\.params\.id\)/, 'checked before the DELETE runs');
});

test('a padded attract playlist id: validate stores it trimmed, and older padded rows still match', () => {
  const cfg = kioskCfg({ attract_playlist_id: `  ${PL_LOOP}\t` });
  assert.equal(attract.validate(db, 'webpage', cfg, WS), null);
  assert.equal(cfg.attract_playlist_id, PL_LOOP, 'normalized in place, so the route stores the trimmed id');

  // A row written before that (or by another path) with the padding still in it.
  const PL_PAD = 'pl-at-pad', W_PAD = 'w-at-pad', D_PAD = 'd-at-pad';
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name, status, published_snapshot) VALUES (?, ?, ?, 'Padded loop', 'published', ?)")
    .run(PL_PAD, U, WS, JSON.stringify([img('pad.png')]));
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, 'webpage', 'Padded kiosk', ?)")
    .run(W_PAD, U, WS, JSON.stringify(kioskCfg({ attract_playlist_id: ` ${PL_PAD} ` })));
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name, status, published_snapshot) VALUES ('pl-at-padhome', ?, ?, 'Padded home', 'published', '[]')").run(U, WS);
  db.prepare("INSERT INTO playlist_items (playlist_id, widget_id, sort_order) VALUES ('pl-at-padhome', ?, 0)").run(W_PAD);
  db.prepare("INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, playlist_id, playlist_source) VALUES (?, ?, ?, 'Pad', ?, 'pl-at-padhome', 'device')")
    .run(D_PAD, U, WS, crypto.randomUUID().slice(0, 6));
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES ('w-at-padclock', ?, ?, 'clock', 'Clock', '{}')").run(U, WS);
  db.prepare("INSERT INTO playlist_items (playlist_id, widget_id, sort_order) VALUES (?, 'w-at-padclock', 0)").run(PL_PAD);

  assert.deepEqual(attract.widgetsNamingAttractPlaylist(db, PL_PAD).map((w) => w.id), [W_PAD], 'the delete is still refused');
  const { devicesPlayingWidget } = require('../lib/devices-playing');
  assert.deepEqual(attract.devicesForAttractPlaylist(db, PL_PAD, devicesPlayingWidget), [D_PAD], 'publishing still reaches the screen');
  assert.deepEqual(attract.kioskWidgetsLoopingItem(db, 'widget_id', 'w-at-padclock'), [W_PAD], 'an item edit still reaches it');
});

test('Android and native restart the attract clock when a visitor session is released', () => {
  const root = path.join(__dirname, '..', '..');
  const main = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/remotedisplay/player/MainActivity.kt'), 'utf8');
  assert.match(main, /onRelease = \{ attract\?\.onKioskTouch\(\); playlistController\.release\(\) \}/);
  const app = fs.readFileSync(path.join(root, 'native/screentinker_native/app.py'), 'utf8');
  assert.match(app, /release=self\._kiosk_released/);
  assert.match(app, /def _kiosk_released\(self\):[\s\S]*?attract\.touched\(\)[\s\S]*?self\.engine\.controller\.release\(\)/);
});
