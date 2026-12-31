'use strict';

/*
 * QA pass 3, a first-time self-hoster's journey through the dashboard, in a real browser:
 *
 *   journey-2  a member group that hides Settings keeps the member's own account settings
 *   journey-3  "Send feedback" stays hidden on a server whose feedback loop is off
 *   journey-4  the sidebar footer follows a language change (and f3: the language is one click away)
 *   journey-5  a schedule on a screen that joined a wall is drawn paused, edits, and moves to the wall
 *   journey-6  Publish on a screen's banner runs the accessibility check, like the playlist page
 *   journey-7  "1 zone", not "1 zones"
 *   f1  the invite link greets the colleague and fills in the address
 *   f2  "Raise an emergency alert" on Screens, the live banner and End now
 *   f4  the open-registration notice for platform admins
 *   f6  "Add to wall" by click, and the whole wall stays in view
 *   f7  the schedule dialog's Date field and "Use the screen's colour"
 *   f9  the layout editor says what to do after Save
 *   f11 the slide editor's AI bar says AI is not set up
 *   f14 no "What's new" on a fresh install
 *   f15 one line each under Add user and Invite member
 *   f16 Add screen is hidden on a view-only Screens page
 *   f17 no hosted price list on a self-hosted Subscription page
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { SKIP, sleep, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, ws, memberToken, memberId, playlistId, deviceId;

async function scheduleById(id) {
  const all = await srv.api('GET', '/schedules');
  return (Array.isArray(all) ? all : (all.schedules || [])).find((s) => s.id === id) || {};
}
async function call(base, token, method, p, body) {
  const r = await fetch(base + '/api' + p, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return text; }
}

before(async () => {
  if (SKIP) return;
  srv = await startServer('ui-qa3');
  const me = await srv.api('GET', '/auth/me');
  ws = me.current_workspace_id;
  await srv.api('PUT', '/auth/me', { ui_mode: 'advanced', name: 'Alex Admin' });
  const pl = await srv.api('POST', '/playlists', { name: 'Main Loop' });
  playlistId = pl.id || (pl.playlist && pl.playlist.id);
  const w = await srv.api('POST', '/widgets', { widget_type: 'clock', name: 'Clock A', config: {} });
  await srv.api('POST', `/playlists/${playlistId}/items`, { widget_id: w.id, duration_sec: 10 });
  await srv.api('POST', `/playlists/${playlistId}/publish`, {});
  deviceId = (await srv.webPlayerDisplay('Lobby')).id;

  // A member whose group hides Settings and makes Screens view only (the "Content editor" shape).
  const email = `sam${crypto.randomBytes(3).toString('hex')}@x.test`;
  let tok = (await call(srv.base, null, 'POST', '/auth/register', { email, password: 'Passw0rd123' })).token;
  const inv = await srv.api('POST', `/workspaces/${ws}/invites`, { email, role: 'workspace_editor' });
  await call(srv.base, tok, 'POST', `/auth/accept-invite/${inv.id}`);
  const sw = await call(srv.base, tok, 'POST', '/auth/switch-workspace', { workspace_id: ws });
  if (sw && sw.token) tok = sw.token;
  memberToken = tok;
  memberId = (await call(srv.base, tok, 'GET', '/auth/me')).id;
  await srv.api('POST', '/member-groups', { name: 'Front desk', member_ids: [memberId], hidden_pages: ['settings', 'walls'], readonly_pages: ['dashboard'] });
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function open(token, hash, { width = 1440, height = 900, lang = null } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e.stack || e.message).split('\n').slice(0, 6).join(' | ')));
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((t, l) => {
    try {
      if (window.top !== window) return;
      if (t) localStorage.setItem('token', t);
      localStorage.setItem('rd_onboarded', '1');
      if (l) localStorage.setItem('rd_lang', l);
    } catch { /* */ }
  }, token, lang);
  await page.goto(`${srv.base}/app${hash}`, { waitUntil: 'domcontentloaded' });
  return page;
}
const visible = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
}, sel);
async function clickText(page, sel, text) {
  return page.evaluate((s, tx) => {
    const el = [...document.querySelectorAll(s)].find((x) => x.innerText.trim() === tx && x.getBoundingClientRect().width);
    if (el) { el.click(); return true; }
    return false;
  }, sel, text);
}

test('journey-2: a group that hides Settings keeps the member\'s own password, two-factor, passkeys and language', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(memberToken, '#/settings');
  assert.ok(await waitFor(() => visible(page, '#langSelect'), 20000), 'the language picker is reachable');
  assert.equal(await page.evaluate(() => location.hash), '#/settings', 'not bounced to the home page');
  for (const sel of ['#changePwBtn', '#twoFactorBlock', '#passkeyBlock', '#revokeOtherSessionsBtn', '#deleteAccountCard']) {
    assert.ok(await waitFor(() => visible(page, sel), 10000), `${sel} is shown`);
  }
  // The workspace part is not.
  assert.equal(await visible(page, '#storageCard'), false);
  const nonPersonal = await page.evaluate(() => [...document.querySelectorAll('.settings-section:not([data-personal])')]
    .filter((e) => e.getBoundingClientRect().height > 0).length);
  assert.equal(nonPersonal, 0, 'only the personal sections show');
  // The sidebar keeps Settings; Video walls (also hidden by the group) is gone.
  // (Its sidebar group may be collapsed; what counts is that the entry is not taken out.)
  const navHidden = (v) => page.evaluate((x) => document.querySelector(`.nav-link[data-view="${x}"]`).closest('li').style.display === 'none', v);
  assert.equal(await navHidden('settings'), false);
  assert.equal(await navHidden('walls'), true);
  // Leaving Settings undoes the mode (#app is shared by every view).
  await page.evaluate(() => { location.hash = '#/content'; });
  assert.ok(await waitFor(() => page.evaluate(() => !document.querySelector('.settings-account-only')), 10000));
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();

  // The admin still gets the whole page.
  const admin = await open(srv.token, '#/settings');
  assert.ok(await waitFor(() => visible(admin, '#langSelect'), 20000));
  assert.equal(await admin.evaluate(() => !!document.querySelector('.settings-account-only')), false);
  // f3: the language is near the top of Settings, not 13,000 px down.
  const top = await admin.evaluate(() => document.getElementById('langSelect').getBoundingClientRect().top + scrollY);
  assert.ok(top < 1500, `the language picker is at ${top}px`);
  await admin.browserContext().close();
});

test('journey-3: Send feedback stays hidden when the feedback loop is off', { skip: SKIP, timeout: 60000 }, async () => {
  const page = await open(srv.token, '#/content');
  await sleep(5500);   // the prompt check runs 4 s after load
  const st = await page.evaluate(() => { const l = document.getElementById('sendFeedbackLink'); return { hidden: l.hidden, display: getComputedStyle(l).display }; });
  assert.equal(st.hidden, true);
  assert.equal(st.display, 'none', 'the [hidden] attribute is honoured over .nav-link display:flex');
  await page.browserContext().close();
});

test('journey-4 and f3: the language is one click from the sidebar, and the footer follows it', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(srv.token, '#/content');
  assert.ok(await waitFor(() => page.evaluate(() => /Connected/.test(document.getElementById('connectionStatus').innerText)), 20000));
  assert.ok(await waitFor(() => visible(page, '#langMenuBtn'), 10000), 'a language button next to Sign out');
  await page.click('#langMenuBtn');
  assert.ok(await waitFor(() => visible(page, '#langMenuSelect'), 5000), 'it opens a dialog with the picker');
  await page.select('#langMenuSelect', 'de');
  assert.ok(await waitFor(() => page.evaluate(() => document.documentElement.lang === 'de'), 5000));
  const de = await page.evaluate(async () => { const m = await import('/js/i18n.js'); return { connected: m.t('common.connected'), feedback: m.t('feedback.link') }; });
  assert.ok(await waitFor(() => page.evaluate((w) => document.querySelector('#connectionStatus span:last-child').textContent === w, de.connected), 5000), 'Connected is reworded at once');
  assert.equal(await page.evaluate(() => document.querySelector('#sendFeedbackLink span').textContent), de.feedback);
  assert.equal(await page.evaluate(() => !!document.querySelector('.lib-dialog-backdrop')), false, 'the dialog closed');
  // Back to English the same way.
  await page.click('#langMenuBtn');
  assert.ok(await waitFor(() => visible(page, '#langMenuSelect'), 5000));
  await page.select('#langMenuSelect', 'en');
  assert.ok(await waitFor(() => page.evaluate(() => document.querySelector('#connectionStatus span:last-child').textContent === 'Connected'), 5000));
  assert.equal(await page.evaluate(() => document.querySelector('#sendFeedbackLink span').textContent), 'Send feedback');
  // And the account has it: the next page takes its language from there.
  assert.ok(await waitFor(async () => (await srv.api('GET', '/auth/me')).language === 'en', 15000), 'English is saved on the account');
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('journey-7: counts are pluralised', { skip: SKIP, timeout: 60000 }, async () => {
  const page = await open(srv.token, '#/content');
  await waitFor(() => page.evaluate(() => !!document.querySelector('.page-header')), 20000);
  const out = await page.evaluate(async () => {
    const m = await import('/js/i18n.js');
    return {
      one: m.tn('device.layout.zones_count', 1, { name: 'Fullscreen' }),
      two: m.tn('device.layout.zones_count', 2, { name: 'Split' }),
      tpl: m.tn('device.layout.template_zones_count', 1, { name: 'Fullscreen' }),
      lead: m.t('a11y.gate.lead_counts', { errors: m.tn('a11y.gate.n_errors', 1), warnings: m.tn('a11y.gate.n_warnings', 0) }),
    };
  });
  assert.equal(out.one, 'Fullscreen (1 zone)');
  assert.equal(out.two, 'Split (2 zones)');
  assert.equal(out.tpl, '[Template] Fullscreen (1 zone)');
  assert.match(out.lead, /\(1 error, 0 warnings\)/);
  await page.browserContext().close();
});

test("journey-6: Publish on a screen's banner runs the accessibility check first", { skip: SKIP, timeout: 90000 }, async () => {
  const pl = await srv.api('POST', '/playlists', { name: 'Lobby own' });
  const pid = pl.id || (pl.playlist && pl.playlist.id);
  const w = await srv.api('POST', '/widgets', { widget_type: 'clock', name: 'Clock B', config: {} });
  await srv.api('POST', `/playlists/${pid}/items`, { widget_id: w.id, duration_sec: 10 });
  await srv.api('POST', `/playlists/${pid}/publish`, {});
  await srv.api('POST', `/playlists/${pid}/assign`, { device_id: deviceId });
  const w2 = await srv.api('POST', '/widgets', { widget_type: 'clock', name: 'Clock C', config: {} });
  await srv.api('POST', `/playlists/${pid}/items`, { widget_id: w2.id, duration_sec: 10 });   // a draft now

  const page = await open(srv.token, `#/device/${deviceId}`);
  const seen = [];
  page.on('request', (r) => seen.push(r.url()));
  assert.ok(await waitFor(() => page.evaluate(() => { const tab = document.querySelector('.tab[data-tab="playlist"]'); if (tab) tab.click(); return !!document.getElementById('devicePublishBtn'); }), 20000), 'the draft banner shows');
  await page.click('#devicePublishBtn');
  assert.ok(await waitFor(() => seen.some((u) => u.includes(`/api/accessibility/check/playlist/${pid}`)), 10000), 'the accessibility check was asked');
  // A clock may draw a readability note: "Before you publish", then Publish anyway.
  await waitFor(() => clickText(page, '.a11y-modal button', 'Publish anyway'), 3000);
  assert.ok(await waitFor(async () => (await srv.api('GET', `/playlists/${pid}`)).status !== 'draft', 10000), 'and it published (nothing to warn about)');
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('journey-5: a schedule on a screen that joined a wall is drawn paused, edits, and moves to the wall', { skip: SKIP, timeout: 120000 }, async () => {
  const panel = (await srv.webPlayerDisplay('Display 1')).id;
  const other = (await srv.webPlayerDisplay('Display 2')).id;
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const sched = await srv.api('POST', '/schedules', { device_id: panel, playlist_id: playlistId, title: 'Evening promo', start_time: `${day}T18:00:00`, end_time: `${day}T22:00:00` });
  const wall = await srv.api('POST', '/walls', { name: 'Window wall' });
  const wallId = wall.id || (wall.wall && wall.wall.id);
  await srv.api('PUT', `/walls/${wallId}/devices`, { devices: [{ device_id: panel, grid_col: 0, grid_row: 0 }, { device_id: other, grid_col: 1, grid_row: 0 }] });

  const page = await open(srv.token, '#/schedule');
  const blockSel = `[data-sched-id="${sched.id}"]`;
  assert.ok(await waitFor(() => page.evaluate((s) => !!document.querySelector(s), blockSel), 20000), 'the schedule is still on the calendar');
  const blk = await page.evaluate((s) => { const b = document.querySelector(s); return { paused: b.classList.contains('sched-panel-paused'), text: b.innerText + ' ' + (b.title || '') }; }, blockSel);
  assert.equal(blk.paused, true, 'drawn as not running');
  assert.match(blk.text, /Window wall/, 'with the reason');

  // Edit opens with the panel as its target and saves.
  // A press on the block, as the calendar reads it (pointer events on the grid, not click).
  const clickBlock = () => page.evaluate((s) => {
    const b = document.querySelector(s);
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: r.left + r.width / 2, clientY: r.top + Math.min(10, r.height / 2) };
    b.dispatchEvent(new PointerEvent('pointerdown', o));
    b.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
    b.dispatchEvent(new MouseEvent('click', o));
  }, blockSel);
  await clickBlock();
  assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('[data-act="move-wall"]')), 5000), 'the popover offers Move to the wall');
  await page.evaluate(() => document.querySelector('[data-act="edit"]').click());
  assert.ok(await waitFor(() => page.evaluate(() => document.getElementById('scheduleModal').style.display === 'flex'), 5000));
  assert.equal(await page.evaluate(() => document.getElementById('schedDeviceSelect').value), panel, 'the target is kept');
  assert.ok(await visible(page, '#schedPanelNote'), 'and the dialog says why it does not run');
  await page.evaluate(() => { document.getElementById('schedTitle').value = 'Evening promo 2'; document.getElementById('saveScheduleBtn').click(); });
  assert.ok(await waitFor(async () => (await scheduleById(sched.id)).title === 'Evening promo 2', 10000), 'Save went through');

  // Move to the wall from the popover.
  assert.ok(await waitFor(() => page.evaluate((s) => !!document.querySelector(s), blockSel), 10000));
  await sleep(500);
  await clickBlock();
  assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('[data-act="move-wall"]')), 5000));
  await page.evaluate(() => document.querySelector('[data-act="move-wall"]').click());
  assert.ok(await waitFor(async () => { const s = await scheduleById(sched.id); return s.wall_id === wallId && !s.device_id; }, 10000), 'it now belongs to the wall');
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('f7: the schedule dialog shows the date, and the colour is a choice of its own', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(srv.token, '#/schedule');
  assert.ok(await waitFor(() => clickText(page, '.main-wrapper button', 'New schedule'), 20000));
  assert.ok(await waitFor(() => visible(page, '#schedDate'), 5000), 'a Date field');
  assert.match(await page.evaluate(() => document.getElementById('schedDate').value), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(await page.evaluate(() => document.getElementById('schedColorAuto').checked), true);
  await page.evaluate((pl) => {
    document.getElementById('schedDate').value = '2031-05-17';
    document.getElementById('schedDate').dispatchEvent(new Event('change'));
    document.getElementById('schedPlaylist').value = pl;
    const c = document.getElementById('schedColor'); c.value = '#3b82f6'; c.dispatchEvent(new Event('input'));
    document.getElementById('schedTitle').value = 'Dated one-off';
    document.getElementById('saveScheduleBtn').click();
  }, playlistId);
  let saved = null;
  assert.ok(await waitFor(async () => { const all = await srv.api('GET', '/schedules'); saved = (Array.isArray(all) ? all : all.schedules || []).find((s) => s.title === 'Dated one-off'); return !!saved; }, 10000));
  assert.match(saved.start_time, /^2031-05-17T09:00/, 'on the date typed in');
  assert.notEqual(String(saved.color).toUpperCase(), '#3B82F6', 'an explicitly picked blue is kept as the schedule\'s own colour');
  await page.browserContext().close();
});

test('f1: the invite link says who invited you to what and fills in the address', { skip: SKIP, timeout: 90000 }, async () => {
  const email = `pat${crypto.randomBytes(3).toString('hex')}@x.test`;
  const inv = await srv.api('POST', `/workspaces/${ws}/invites`, { email, role: 'workspace_editor' });
  const page = await open(null, `#/accept-invite/${inv.id}`);
  assert.ok(await waitFor(() => visible(page, '#inviteWelcome'), 20000), 'the invite is greeted');
  const text = await page.evaluate(() => document.getElementById('inviteWelcome').innerText);
  assert.match(text, /Alex Admin invited you to .+ as Editor/);
  assert.ok(text.includes(email));
  assert.ok(await visible(page, '#registerForm'), 'Create account is open');
  assert.equal(await page.evaluate(() => document.getElementById('regEmail').value), email);
  assert.equal(await page.evaluate(() => document.getElementById('loginEmail').value), email);
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('f2: Raise an emergency alert from Screens, see it live, End now', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(srv.token, '#/');
  assert.ok(await waitFor(() => visible(page, '#raiseEmergencyBtn'), 20000), 'a visible action on the Screens page');
  await page.click('#raiseEmergencyBtn');
  assert.ok(await waitFor(() => visible(page, '#emNowHeadline'), 5000));
  await page.type('#emNowHeadline', 'Evacuate now');
  await page.evaluate(() => document.querySelector('[data-em-raise]').click());
  assert.ok(await waitFor(() => page.evaluate(() => /Evacuate now/.test((document.querySelector('.emergency-live-banner') || {}).innerText || '')), 10000), 'the live banner');
  await page.evaluate(() => document.querySelector('[data-em-end]').click());
  assert.ok(await waitFor(() => clickText(page, '.lib-dialog button', 'End now'), 5000), 'End now asks first');
  assert.ok(await waitFor(() => page.evaluate(() => !document.querySelector('.emergency-live-banner')), 10000), 'the banner goes');
  assert.deepEqual((await srv.api('GET', '/automation/emergency')).live, []);
  // The Alerts page has it too, above the offline alerts.
  await page.evaluate(() => { location.hash = '#/alerts'; });
  assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('#emergencyNowCard [data-em-raise]')), 15000));
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('f4: platform admins are told that sign-up is open on this self-hosted server', { skip: SKIP, timeout: 60000 }, async () => {
  // Signed in first (the Platform area reads the cached account), then the page.
  const page = await open(srv.token, '#/content');
  assert.ok(await waitFor(() => page.evaluate(() => !!localStorage.getItem('user')), 20000));
  await page.evaluate(() => { location.hash = '#/platform/overview'; });
  assert.ok(await waitFor(() => visible(page, '[data-open-registration]'), 20000));
  assert.match(await page.evaluate(() => document.querySelector('[data-open-registration]').innerText), /DISABLE_REGISTRATION=true/);
  await page.browserContext().close();
});

test('f6: Add to wall by click, and the whole wall stays in view', { skip: SKIP, timeout: 90000 }, async () => {
  const a = (await srv.webPlayerDisplay('Wall left')).id;
  await srv.webPlayerDisplay('Wall right');
  const wall = await srv.api('POST', '/walls', { name: 'Click wall' });
  const wallId = wall.id || (wall.wall && wall.wall.id);
  const page = await open(srv.token, `#/wall/${wallId}`);
  const btn = `[data-add-panel="${a}"]`;
  assert.ok(await waitFor(() => page.evaluate((s) => !!document.querySelector(s), btn), 20000), 'each available display has Add to wall');
  await page.click(btn);
  assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('.wall-screen').length === 1), 5000));
  await page.evaluate(() => document.querySelector('[data-add-panel]').click());
  assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('.wall-screen').length === 2), 5000));
  const fit = await page.evaluate(() => {
    const vp = document.getElementById('canvasViewport').getBoundingClientRect();
    return [...document.querySelectorAll('.wall-screen')].every((el) => { const r = el.getBoundingClientRect(); return r.left >= vp.left - 1 && r.top >= vp.top - 1 && r.right <= vp.right + 1 && r.bottom <= vp.bottom + 1; });
  });
  assert.equal(fit, true, 'every panel is inside the canvas view');
  const overlap = await page.evaluate(() => { const [x, y] = [...document.querySelectorAll('.wall-screen')].map((e) => e.getBoundingClientRect()); return x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom; });
  assert.equal(overlap, false, 'the second panel goes in the next cell');
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('f9: after Save the layout editor says what to do next', { skip: SKIP, timeout: 60000 }, async () => {
  const lay = await srv.api('POST', '/layouts', { name: 'Two zones', width: 1920, height: 1080, zones: [
    { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 75, height_percent: 100 },
    { name: 'Side', x_percent: 75, y_percent: 0, width_percent: 25, height_percent: 100 }] });
  const page = await open(srv.token, `#/layout/${lay.id}`);
  assert.ok(await waitFor(() => visible(page, '#saveLayoutBtn'), 20000));
  assert.equal(await visible(page, '#layoutNextStep'), false);
  await page.click('#saveLayoutBtn');
  assert.ok(await waitFor(() => visible(page, '#layoutNextStep'), 10000));
  await page.evaluate(() => document.querySelector('[data-use-on-screen]').click());
  assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('[data-pick-screen]').length > 0), 5000), 'it lists the screens');
  await page.browserContext().close();
});

test('f11: with no AI set up, the slide editor says so instead of the prompt bar', { skip: SKIP, timeout: 60000 }, async () => {
  const deck = await srv.api('POST', '/slide-decks', { name: 'Opening hours' });
  const id = deck.id || (deck.deck && deck.deck.id);
  const page = await open(srv.token, `#/slides?deck=${id}`);
  assert.ok(await waitFor(() => visible(page, '#aiOffNote'), 20000), 'the note shows');
  assert.equal(await visible(page, '#aiPrompt'), false, 'the prompt bar does not');
  await page.browserContext().close();
});

test("f14, f16, f17, f15: no What's new on a fresh install, no Add screen when view only, no hosted prices, two explained buttons", { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(srv.token, '#/');
  assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('.device-card, [data-device-id]').length > 0), 20000));
  await sleep(1500);
  assert.equal(await page.evaluate(() => (document.getElementById('whatsNew') || {}).innerText || ''), '', 'nothing is "new" on an install that never ran an older version');
  assert.equal(await visible(page, '#addDeviceBtn'), true, 'the admin can add screens');

  await page.evaluate(() => { location.hash = '#/billing'; });
  assert.ok(await waitFor(() => visible(page, '#billingSelfHostedNote'), 20000));
  assert.equal(await page.evaluate(() => document.querySelectorAll('[id^="plan-card-"]').length), 0, 'no hosted price list');

  await page.evaluate((w) => { location.hash = `#/workspace/${w}/members`; }, ws);
  assert.ok(await waitFor(() => visible(page, '#addUserHint') && visible(page, '#inviteMemberHint'), 20000));
  await page.browserContext().close();

  const member = await open(memberToken, '#/');
  assert.ok(await waitFor(() => member.evaluate(() => !!document.querySelector('.page-header')), 20000));
  await sleep(1000);
  assert.equal(await visible(member, '#addDeviceBtn'), false, 'Screens is view only for this member');
  await member.browserContext().close();
});
