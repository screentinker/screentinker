'use strict';

/*
 * QA pass 5 (fresh friction): a video wall's follower panel logs no plays (only the leader does), so
 * Reports showed it as a screen that played nothing all day. The summary lists each follower with
 * its wall and leader, and the Reports page says where its plays are counted.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer } = require('./helpers/web-player-e2e');

let srv;
before(async () => { srv = await startServer('report-followers'); });
after(() => { if (srv) srv.stop(); });

test('the summary names the wall and leader of a follower panel', { timeout: 60000 }, async () => {
  const a = await srv.webPlayerDisplay('Wall left');
  const b = await srv.webPlayerDisplay('Wall right');
  const solo = await srv.webPlayerDisplay('Lobby');
  const w = await srv.api('POST', '/walls', { name: 'Window wall' });
  const wallId = w.id || (w.wall && w.wall.id);
  await srv.api('PUT', `/walls/${wallId}/devices`, { devices: [{ device_id: a.id, grid_col: 0, grid_row: 0 }, { device_id: b.id, grid_col: 1, grid_row: 0 }] });
  await srv.api('PUT', `/walls/${wallId}`, { leader_device_id: a.id });

  const all = await srv.api('GET', '/reports/summary');
  assert.deepEqual(all.wall_followers, [{
    device_id: b.id, device_name: 'Wall right', wall: { id: wallId, name: 'Window wall' }, leader_device_id: a.id, leader_name: 'Wall left',
  }]);

  const one = await srv.api('GET', `/reports/summary?device_id=${b.id}`);
  assert.equal(one.wall_followers.length, 1, 'filtered to the follower: it is named');
  assert.equal((await srv.api('GET', `/reports/summary?device_id=${a.id}`)).wall_followers.length, 0, 'the leader is not a follower');
  assert.equal((await srv.api('GET', `/reports/summary?device_id=${solo.id}`)).wall_followers.length, 0, 'a screen on no wall is not either');
});

test('the Reports page shows the follower note through i18n and esc()', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'reports.js'), 'utf8');
  assert.match(src, /summary\.wall_followers/);
  assert.match(src, /t\('report\.wall_follower', \{ wall: /);
  assert.match(src, /p\.textContent = followerText\(followerOnly\);/);
  assert.match(src, /esc\(followerText\(f\)\)/);
  for (const lang of fs.readdirSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'i18n')).filter((f) => f.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'i18n', lang), 'utf8');
    const m = text.match(/'report\.wall_follower': "((?:[^"\\\n]|\\.)*)"/);
    assert.ok(m, `${lang} has report.wall_follower`);
    assert.ok(m[1].includes('{wall}') && m[1].includes('{leader}'), `${lang} keeps both placeholders`);
  }
});
