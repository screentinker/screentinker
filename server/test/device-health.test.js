'use strict';

// Device health and OS updates (lib/device-health.js): what a player's OS report is allowed to
// store, the warnings it turns into, which policy a screen follows, and when the scheduler may
// send an OS upgrade. The player side is native/tests/test_os_health.py.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('../lib/device-health');
const caps = require('../lib/player-capabilities');
const { validateCommand, ALLOWED_COMMANDS, ADMIN_ONLY_COMMANDS } = require('../lib/device-command');

const NOW = 1_800_000_000;

function report(over = {}) {
  return H.sanitizeHealth({
    os: 'Debian GNU/Linux 13 (trixie)', kernel: '6.12.47+rpt-rpi-2712',
    updates: 491, security_updates: 6, security_packages: ['libevent-2.1-7t64', 'gstreamer1.0-libav'],
    reboot_required: false, power: {}, auto_update_supported: true, checked_at: 1, ...over,
  });
}

test('a report is cut down to known, typed, bounded fields', () => {
  const r = H.sanitizeHealth({
    os: 'x'.repeat(500), updates: '12', security_updates: -4, evil: '<script>',
    security_packages: ['ok-pkg', '<img src=x>', 7, ...Array(100).fill('p')],
    power: { undervoltage_now: 1, extra: true }, reboot_required: 'yes',
    last_upgrade: { mode: 'rm -rf', state: 'done' },
  });
  assert.equal(r.os.length, 80);
  assert.equal(r.updates, 12);
  assert.equal(r.security_updates, 0);
  assert.equal('evil' in r, false);
  assert.equal(r.security_packages[0], 'ok-pkg');
  assert.ok(!r.security_packages.includes('<img src=x>'));
  assert.equal(r.security_packages.length, 50);
  assert.deepEqual(Object.keys(r.power).sort(), ['low_power_standby', 'soft_temp_limit_now', 'throttled_now', 'throttled_seen', 'undervoltage_now', 'undervoltage_seen']);
  assert.equal(r.power.undervoltage_now, true);
  assert.equal(r.reboot_required, false, 'only a real boolean (or 1) counts');
  assert.equal(r.last_upgrade, null, 'an unknown mode is dropped');
  assert.equal(H.sanitizeHealth(null), null);
  assert.equal(H.sanitizeHealth([1, 2]), null);
  assert.ok(JSON.stringify(H.sanitizeHealth({ os: 'a', security_packages: Array(5000).fill('a'.repeat(100)) })).length < 8000);
});

test('unknown (null) update counts stay unknown, never "up to date"', () => {
  const r = H.sanitizeHealth({ updates: null, security_updates: null });
  assert.equal(r.updates, null);
  assert.equal(r.security_updates, null);
  assert.deepEqual(H.healthWarnings(r, NOW, null, NOW), []);
});

test('warnings: power first, then reboot and updates, then disk and heat', () => {
  const r = report({ reboot_required: true, power: { undervoltage_now: true } });
  const w = H.healthWarnings(r, NOW, { storage_free_mb: 200, storage_total_mb: 30000, temperature_c: 84.6 }, NOW);
  assert.deepEqual(w.map((x) => x.code), ['undervoltage_now', 'low_disk', 'reboot_required', 'os_security_updates', 'hot']);
  assert.equal(w.find((x) => x.code === 'os_security_updates').count, 6);
  assert.equal(w.find((x) => x.code === 'os_security_updates').total, 491);
  assert.equal(w.find((x) => x.code === 'hot').temperature_c, 85);
});

test('only non-security updates are an info, a past under-voltage a warning', () => {
  const w = H.healthWarnings(report({ security_updates: 0, power: { undervoltage_seen: true } }), NOW, null, NOW);
  assert.deepEqual(w.map((x) => [x.code, x.level]), [['undervoltage_seen', 'warn'], ['os_updates', 'info']]);
});

test('a failed OS upgrade is an error', () => {
  const w = H.healthWarnings(report({ last_upgrade: { mode: 'all', state: 'failed', exit_code: 100 } }), NOW, null, NOW);
  assert.equal(w[0].code, 'os_upgrade_failed');
  assert.equal(w[0].exit_code, 100);
});

test('a stale report raises nothing (the screen stopped reporting, not "still broken")', () => {
  const w = H.healthWarnings(report({ reboot_required: true }), NOW - H.STALE_S - 1, null, NOW);
  assert.deepEqual(w, []);
});

test('the scheduler installs only for an installing policy with something to install', () => {
  const r = report();
  assert.equal(H.osUpdateCommand('notify', r, NOW, NOW), null);
  assert.deepEqual(H.osUpdateCommand('security', r, NOW, NOW), { mode: 'security' });
  assert.deepEqual(H.osUpdateCommand('all', r, NOW, NOW), { mode: 'all' });
  assert.equal(H.osUpdateCommand('security', report({ security_updates: 0 }), NOW, NOW), null);
  assert.deepEqual(H.osUpdateCommand('all', report({ security_updates: 0 }), NOW, NOW), { mode: 'all' });
  assert.equal(H.osUpdateCommand('all', null, null, NOW), null, 'no report: never fire blind');
  assert.equal(H.osUpdateCommand('all', r, NOW - H.STALE_S - 1, NOW), null, 'stale report');
  assert.equal(H.osUpdateCommand('all', report({ last_upgrade: { mode: 'all', state: 'running' } }), NOW, NOW), null);
});

function fakeDb(groupRows) {
  return { prepare: () => ({ all: () => groupRows }) };
}

test('policy precedence: the screen, then its first group that sets one, then notify at 03:00', () => {
  assert.deepEqual(H.effectiveOsUpdate(fakeDb([]), { id: 'd' }), { policy: 'notify', time: '03:00', source: 'default' });
  assert.deepEqual(H.effectiveOsUpdate(fakeDb([{ os_update_policy: 'security', os_update_time: '04:30' }]), { id: 'd' }),
    { policy: 'security', time: '04:30', source: 'group' });
  assert.deepEqual(H.effectiveOsUpdate(fakeDb([{ os_update_policy: 'security', os_update_time: '04:30' }]),
    { id: 'd', os_update_policy: 'all' }), { policy: 'all', time: '04:30', source: 'device' });
  assert.deepEqual(H.effectiveOsUpdate(fakeDb([{ os_update_policy: 'bogus', os_update_time: '99:99' }, { os_update_policy: 'all', os_update_time: null }]),
    { id: 'd', os_update_time: '02:15' }), { policy: 'all', time: '02:15', source: 'group' });
});

// A fake db for the whole chain: group rows for .all(), the workspace row for .get().
function chainDb(groupRows, wsRow) {
  return { prepare: (sql) => ({ all: () => groupRows, get: () => (/FROM workspaces/.test(sql) ? wsRow : undefined) }) };
}

test('policy precedence with a workspace default: screen, then group, then workspace, then notify at 03:00', () => {
  const ws = { os_update_policy: 'security', os_update_time: '01:30' };
  const dev = { id: 'd', workspace_id: 'w' };
  assert.deepEqual(H.effectiveOsUpdate(chainDb([], ws), dev), { policy: 'security', time: '01:30', source: 'workspace' });
  assert.deepEqual(H.effectiveOsUpdate(chainDb([{ os_update_policy: 'all', os_update_time: null }], ws), dev),
    { policy: 'all', time: '01:30', source: 'group' }, 'the group policy wins, the time still falls through to the workspace');
  assert.deepEqual(H.effectiveOsUpdate(chainDb([{ os_update_policy: null, os_update_time: '04:00' }], ws), dev),
    { policy: 'security', time: '04:00', source: 'workspace' }, 'a group that sets only a time keeps the workspace policy');
  assert.deepEqual(H.effectiveOsUpdate(chainDb([], ws), { ...dev, os_update_policy: 'notify' }),
    { policy: 'notify', time: '01:30', source: 'device' });
  assert.deepEqual(H.effectiveOsUpdate(chainDb([], { os_update_policy: 'bogus', os_update_time: '25:00' }), dev),
    { policy: 'notify', time: '03:00', source: 'default' }, 'an invalid stored value is ignored');
  assert.deepEqual(H.effectiveOsUpdate(chainDb([], undefined), dev), { policy: 'notify', time: '03:00', source: 'default' });
  assert.deepEqual(H.effectiveOsUpdate(chainDb([], ws), { id: 'd' }), { policy: 'notify', time: '03:00', source: 'default' },
    'a screen in no workspace has no workspace default');
  // A caller resolving many screens passes the workspace default once.
  assert.deepEqual(H.effectiveOsUpdate(chainDb([], undefined), dev, { policy: 'all', time: '02:00' }),
    { policy: 'all', time: '02:00', source: 'workspace' });
});

test('os_update is allowed, admin-only, validated and gated on system.os_update', () => {
  assert.ok(ALLOWED_COMMANDS.includes('os_update'));
  assert.ok(ALLOWED_COMMANDS.includes('os_health_check'));
  assert.ok(ADMIN_ONLY_COMMANDS.includes('os_update'), 'it installs software as root');
  assert.equal(validateCommand('os_update', { mode: 'all' }).ok, true);
  assert.equal(validateCommand('os_update', { mode: 'security', reboot: false }).ok, true);
  assert.equal(validateCommand('os_update', { mode: 'dist-upgrade' }).ok, false);
  assert.equal(validateCommand('os_update', { mode: 'all', reboot: 'yes' }).ok, false);
  assert.equal(validateCommand('os_update', {}).ok, false);

  const undeclaredPi = { client_type: 'pi', platform: 'Linux/Debian 13 (Raspberry Pi 5)' };
  assert.equal(caps.commandAllowed(undeclaredPi, 'os_update').ok, false, 'in no baseline');
  const declared = { ...undeclaredPi, capabilities: JSON.stringify(['system.reboot', 'system.os_update']) };
  assert.equal(caps.commandAllowed(declared, 'os_update').ok, true);
  assert.equal(caps.commandAllowed(declared, 'os_health_check').ok, true);
});

test('the native Pi player declares system.os_update only with the helper on an apt system', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../native/screentinker_native/platform/linux/ops.py'), 'utf8');
  assert.match(src, /if os_updates_supported\(\):\s*\n\s*caps\.append\("system\.os_update"\)/);
  const helper = require('fs').readFileSync(require('path').join(__dirname, '../../native/packaging/linux/st-helper'), 'utf8');
  assert.match(helper, /os-upgrade\)/);
  // The run is its own script: systemd expands ${...} in a unit's command line, which emptied
  // "${opts[@]}" when the script was inline (apt: "Invalid operation", seen on a Pi 5).
  assert.doesNotMatch(helper, /systemd-run[^\n]*os-upgrade[\s\S]{0,200}bash -c/);
  assert.match(helper, /\/usr\/lib\/screentinker-pi\/st-os-upgrade/);
  const run = require('fs').readFileSync(require('path').join(__dirname, '../../native/packaging/linux/st-os-upgrade'), 'utf8');
  assert.match(run, /upgrade --with-new-pkgs/, 'never full-upgrade unattended: it may remove packages');
  assert.doesNotMatch(run, /apt-get[^\n]*full-upgrade/);
  const build = require('fs').readFileSync(require('path').join(__dirname, '../../native/packaging/linux/build-deb.sh'), 'utf8');
  assert.match(build, /st-os-upgrade" "\$LIB\/st-os-upgrade"/, 'the .deb ships it');
});

test('report-only players (Windows, Android): Check now works, installing does not', () => {
  const win = { client_type: 'native', platform: 'Windows 11', capabilities: JSON.stringify(['system.reboot', 'system.os_health']) };
  assert.equal(caps.commandAllowed(win, 'os_health_check').ok, true);
  assert.equal(caps.commandAllowed(win, 'os_update').ok, false, 'Windows Update installs, not the player');
  const android = { client_type: 'apk', android_version: '14', capabilities: JSON.stringify(['system.os_health']) };
  assert.equal(caps.commandAllowed(android, 'os_health_check').ok, true);
  assert.equal(caps.commandAllowed(android, 'os_update').ok, false);
});

test('Windows updates are stored by KB number; anything else that is not a package name is dropped', () => {
  const h = report({ security_packages: ['KB5070000', 'KB12', 'Cumulative Update (KB5070002)'], other_packages: ['KB5069999', 'firefox'] });
  assert.deepEqual(h.security_packages, ['KB5070000']);
  assert.deepEqual(h.other_packages, ['KB5069999', 'firefox']);
});

test('an Android security patch older than six months warns, a year old is an error', () => {
  const at = (iso) => Math.floor(Date.parse(iso + 'T00:00:00Z') / 1000);
  const warn = (patch, now) => H.healthWarnings(report({ updates: null, security_updates: null, security_patch: patch }), now - 60, null, now)
    .filter((w) => w.code === 'old_security_patch');
  const now = at('2026-12-06');
  assert.deepEqual(warn('2026-11-01', now), [], 'last month is fine');
  assert.equal(warn('2026-05-01', now)[0].level, 'warn');
  assert.equal(warn('2026-05-01', now)[0].patch, '2026-05-01');
  assert.equal(warn('2024-03-01', now)[0].level, 'error');
  assert.equal(warn('2024-03-01', now)[0].months, 33);
  assert.equal(report({ security_patch: '2024-3-1' }).security_patch, null, 'only YYYY-MM-DD is stored');
  assert.equal(report({ security_patch: '<b>' }).security_patch, null);
});

test('Android Low Power Standby is a warning: the screen drops off the network while it sleeps', () => {
  const w = H.healthWarnings(report({ security_updates: 0, updates: 0, power: { low_power_standby: true } }), NOW, null, NOW);
  assert.deepEqual(w.map((x) => [x.code, x.level]), [['low_power_standby', 'warn']]);
  assert.equal(H.sanitizeHealth({ power: { low_power_standby: 'yes' } }).power.low_power_standby, false, 'only a real true counts');
  const en = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/js/i18n/en.js'), 'utf8');
  assert.match(en, /'device\.health\.w\.low_power_standby':/);
});

// Player media storage (android MediaStorage.kt): the low-disk warning says what ScreenTinker itself
// holds, and a playlist that can never fit is its own error, measured on the volume the media is on.
test('low disk carries the media cache size, unless the media is on a drive', () => {
  const tel = { storage_free_mb: 0, storage_total_mb: 8000, cache_mb: 2900, content_mb: 2800 };
  const w = H.healthWarnings(null, null, tel, NOW).find((x) => x.code === 'low_disk');
  assert.equal(w.cache_mb, 2900);
  const onDrive = H.healthWarnings(null, null, { ...tel, media_storage: 'external', media_free_mb: 50000 }, NOW).find((x) => x.code === 'low_disk');
  assert.equal(onDrive.cache_mb, undefined, 'the TV is full of something else: do not blame the media');
  // A player that does not report the cache keeps the old warning exactly.
  assert.deepEqual(H.healthWarnings(null, null, { storage_free_mb: 0, storage_total_mb: 8000 }, NOW), [{ code: 'low_disk', level: 'error', free_mb: 0 }]);
});

test('content bigger than free space plus the whole cache is an error', () => {
  const codes = (tel) => H.healthWarnings(null, null, tel, NOW).map((x) => x.code);
  // 3 GB of content, 500 MB free, 2 GB cached: it can never all be on disk.
  const tooBig = { storage_free_mb: 500, storage_total_mb: 8000, cache_mb: 2000, content_mb: 3000 };
  const w = H.healthWarnings(null, null, tooBig, NOW).find((x) => x.code === 'content_too_big');
  assert.deepEqual(w, { code: 'content_too_big', level: 'error', content_mb: 3000, room_mb: 2500 });
  // Fits once the cache is counted as reclaimable room (it holds most of the content already).
  assert.ok(!codes({ ...tooBig, cache_mb: 2600 }).includes('content_too_big'));
  // On a drive, the drive's free space is the room, not the TV's.
  assert.ok(!codes({ ...tooBig, media_storage: 'external', media_free_mb: 60000 }).includes('content_too_big'));
  assert.ok(codes({ ...tooBig, storage_free_mb: 60000, media_storage: 'external', media_free_mb: 100 }).includes('content_too_big'));
  // Unknown is never a warning: no cache report, no content report, or junk.
  assert.ok(!codes({ storage_free_mb: 10, storage_total_mb: 8000, content_mb: 9000 }).includes('content_too_big'));
  assert.ok(!codes({ storage_free_mb: 10, storage_total_mb: 8000, cache_mb: 'x', content_mb: 9000 }).includes('content_too_big'));
  assert.ok(!codes({ storage_free_mb: 10, storage_total_mb: 8000, cache_mb: 0, content_mb: 0 }).includes('content_too_big'));
});

test('set_media_storage: an enum, android only, gated on storage.media_location', () => {
  assert.ok(ALLOWED_COMMANDS.includes('set_media_storage'));
  assert.ok(!ADMIN_ONLY_COMMANDS.includes('set_media_storage'), 'undone by sending the opposite: write tier');
  assert.deepEqual(validateCommand('set_media_storage', { location: 'external' }), { ok: true });
  assert.deepEqual(validateCommand('set_media_storage', { location: 'internal' }), { ok: true });
  assert.equal(validateCommand('set_media_storage', { location: '/sdcard' }).ok, false);
  assert.equal(validateCommand('set_media_storage', {}).ok, false);
  assert.ok(caps.CAPABILITIES.includes('storage.media_location'));
  assert.equal(caps.commandAllowed({ android_version: '11', capabilities: JSON.stringify(['storage.media_location']) }, 'set_media_storage').ok, true);
  assert.equal(caps.commandAllowed({ platform: 'web', capabilities: JSON.stringify(['storage.media_location']) }, 'set_media_storage').ok, false, 'android only');
  assert.equal(caps.commandAllowed({ android_version: '11', capabilities: JSON.stringify(['display.rotation']) }, 'set_media_storage').ok, false, 'no baseline grants it');
  const en = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/js/i18n/en.js'), 'utf8');
  for (const k of ['content_too_big', 'low_disk_cache']) assert.match(en, new RegExp(`'device\\.health\\.w\\.${k}':`));
});
