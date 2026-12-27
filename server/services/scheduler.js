const { db } = require('../db/database');
// Scale-out: a sweep on a replica must never act on a COPIED workspace (docs/scale-out-design.md §5.5).
const { LOCAL_ROWS_SQL } = require('../lib/replica-proxy');
const { _localParts } = require('../lib/schedule-eval');
const playerCapabilities = require('../lib/player-capabilities');
const { pinnedScheduleTz } = require('../lib/device-timezone');
const { makeClock } = require('../lib/local-clock');

let io = null;

/*
 * QA pass 9 fresh9-3: the tick runs on the wall-clock minute, not every 60 s from boot. Schedules
 * are minute stamps, so a boundary is acted on at the next tick; counted from the server's start
 * second, an override set for 23:00 started at 23:00:45 when the server had booted at :45 past a
 * minute (and ended late by as much). Each tick now arms the next one for just after the coming
 * :00 (TICK_OFFSET_MS past it, so the minute has turned on every clock involved), re-aligned every
 * time, so a slow tick or a drifting timer never accumulates. Overrides start and end within about
 * a second of their minute.
 */
const TICK_OFFSET_MS = 500;
function msToNextTick(nowMs) {
  const into = ((Number(nowMs) % 60000) + 60000) % 60000;
  let ms = 60000 - into + TICK_OFFSET_MS;
  // Woken just before the offset (a timer fired a little early): the same minute's tick is still due.
  if (into < TICK_OFFSET_MS) ms = TICK_OFFSET_MS - into;
  return ms;
}

// timers: a TEST SEAM ({ now, setTimeout }); the live server passes nothing.
function startScheduler(socketIo, timers = {}) {
  io = socketIo;
  const now = timers.now || Date.now;
  const later = timers.setTimeout || setTimeout;
  // Backstop only: evaluateSchedules already contains a failure to the one screen it came from.
  // The server exits on an uncaught exception by design, and this timer must never be the cause.
  const tick = () => {
    try { evaluateSchedules(); }
    catch (e) { console.error('[scheduler] tick failed, will run again in a minute:', (e && e.stack) || e); }
    arm();
  };
  const arm = () => { later(tick, msToNextTick(now())); };
  arm();
  console.log('Scheduler service started');
}

// No in-memory override state: a schedule's effect lives in devices.scheduled_playlist_id /
// scheduled_layout_id, so it survives a restart and reverts by being cleared. The Map that used to
// live here was the reason a restart mid-schedule stranded a device permanently.

// ioOverride lets a test drive one evaluation without startScheduler's minute timer, which keeps
// the process alive and turns the test run into a hang rather than a failure.
function evaluateSchedules(ioOverride, nowOverride, { skipReboots = false, deviceId = null, deviceIds = null, noPush = false, refreshOfflinePlan = false } = {}) {
  const deviceNs = (ioOverride || io)?.of('/device');
  if (!deviceNs) return;

  // nowOverride is a TEST SEAM (the preview-at-time equivalence tests drive the live tick at a fixed
  // instant and compare it with lib/device-simulate.js). The live timer never passes it.
  const now = nowOverride instanceof Date ? nowOverride : new Date();
  let onlineDevices = deviceId
    ? db.prepare(`SELECT * FROM devices WHERE status = 'online' AND id = ? AND ${LOCAL_ROWS_SQL('devices')}`).all(deviceId)
    : db.prepare(`SELECT * FROM devices WHERE status = 'online' AND ${LOCAL_ROWS_SQL('devices')}`).all();
  if (!deviceId && Array.isArray(deviceIds)) {
    const wanted = new Set(deviceIds.filter(Boolean));
    onlineDevices = onlineDevices.filter((device) => wanted.has(device.id));
  }

  const opts = { skipReboots, noPush, refreshOfflinePlan };
  /*
   * Pushes go out AFTER every screen's columns are written (QA time-1). A synced group's payload
   * (group_sync, its leader) is derived from what ALL its members are on, so pushing a member while
   * the next one still had its old column told the first a membership that was about to change.
   */
  const toPush = [];
  for (const device of onlineDevices) {
    /*
     * ⚠️ ONE SCREEN PER TRY. A recurrence string and a time zone are stored as they arrive, and both
     * are parsed in here. A throw used to leave this function, reach the timer, and take the whole
     * server down once a minute for every tenant. Now it costs the one screen it came from this one
     * tick: its scheduled columns are left as they were, so it keeps playing what it had (R9), and
     * the walk goes on to the next screen.
     */
    try { if (evaluateDevice(device, now, deviceNs, opts)) toPush.push(device.id); }
    catch (e) { warnOnce(device.id, e); }
  }
  // A member that switched changes its synced group's cohorts, and with them who leads the members
  // that did NOT switch (regression-p3-4: they kept a group_sync block, is_leader included, from
  // before the split). So the other online members of its sync-enabled groups are pushed too.
  if (toPush.length && !noPush) {
    try {
      const push = new Set(toPush);
      const siblings = db.prepare(`SELECT DISTINCT o.device_id AS id FROM device_group_members m
          JOIN device_groups g ON g.id = m.group_id AND g.sync_enabled = 1
          JOIN device_group_members o ON o.group_id = m.group_id
          JOIN devices d ON d.id = o.device_id AND d.status = 'online'
         WHERE m.device_id = ?`);
      for (const id of toPush) for (const r of siblings.all(id)) push.add(r.id);
      toPush.splice(0, toPush.length, ...push);
    } catch (e) { warnOnce('group-sync-siblings', e); }
  }
  for (const id of toPush) {
    try { pushPlaylistToDevice(id, deviceNs); }
    catch (e) { warnOnce(id, e); }
  }
}

// One line per screen per distinct message, not one a minute for ever.
const _warned = new Map();
function warnOnce(deviceId, e) {
  const msg = String((e && e.message) || e);
  if (_warned.get(deviceId) === msg) return;
  if (_warned.size > 5000) _warned.clear();
  _warned.set(deviceId, msg);
  console.warn(`[scheduler] skipped screen ${deviceId} this tick (it keeps what it was playing): ${msg}`);
}

/*
 * A zone that Intl does not know (a typo in the override, or whatever a player chose to report)
 * reads as "no zone": the server clock, exactly as for a screen that reports none. Losing the
 * schedule altogether, or throwing, would both be worse than being an hour out.
 */
function localParts(now, tz) {
  if (!tz) return _localParts(now, tz);
  try { return _localParts(now, tz); }
  catch (e) { if (e instanceof RangeError) return _localParts(now, null); throw e; }
}

function evaluateDevice(device, now, deviceNs, { skipReboots, noPush, refreshOfflinePlan }) {
  {
    // #12 scheduled reboot — evaluated independently of playlist/layout overrides.
    // OS updates at the maintenance time (lib/device-health.js). Same skip as the reboot: both
    // are a once-a-day action at a wall-clock time, and both can reboot the screen.
    // ⚠️ When an update goes out, the nightly reboot waits for the next tick (it stays due for
    // REBOOT_WINDOW_MIN): the player runs commands concurrently, so a reboot sent in the same tick
    // could land before the install has started. A minute later the install is running and the
    // helper holds the reboot until it ends (st-helper reboot).
    if (!skipReboots) {
      const osSent = maybeOsUpdateDevice(device, now, deviceNs);
      if (!osSent) maybeRebootDevice(device, now, deviceNs);
    }

    // Which schedules this screen follows and on whose clock: one definition, shared with the
    // "what will this screen show at…" preview (lib/device-simulate.js), so the forecast and the
    // tick can never disagree about which schedule wins.
    const schedules = schedulesForDevice(device);
    // The clock is only looked up when there is something to evaluate, as before the split.
    const active = schedules.length ? pickActiveSchedule(schedules, now, scheduleClockTz(device)) : undefined;

    /*
     * ⚠️ A schedule writes its OWN columns and never touches devices.playlist_id or layout_id.
     *
     * This used to overwrite them and remember the previous values in an in-memory Map, which had
     * two consequences. A server restart during an active schedule lost the Map, so the device was
     * stranded on the scheduled playlist FOREVER — nothing on the row recorded that it had been
     * temporary. And a schedule was indistinguishable from an operator's own choice, because both
     * ended up as the same column.
     *
     * With dedicated columns, "revert" is not "restore what I memorised" — it is "clear the
     * column", and the values a schedule used to clobber were never written over in the first
     * place. That makes every tick idempotent and the whole thing self-healing across a restart:
     * the next evaluation simply re-derives whether a schedule is active.
     *
     * Resolution order lives in the view (lib/playlist-resolver-sql.js), where scheduled_playlist_id
     * sits ABOVE the device's own — a schedule is meant to win while it runs, and only while it runs.
     */
    const wantPlaylist = active?.playlist_id || null;
    const wantLayout = active?.layout_id || null;
    const changed = wantPlaylist !== (device.scheduled_playlist_id || null)
      || wantLayout !== (device.scheduled_layout_id || null);

    if (changed) {
      db.prepare('UPDATE devices SET scheduled_playlist_id = ?, scheduled_layout_id = ? WHERE id = ?')
        .run(wantPlaylist, wantLayout, device.id);
    }

    // true = push this screen's payload once every screen's columns are written (evaluateSchedules).
    return !!((changed || (refreshOfflinePlan && playerCapabilities.supports(device, 'offline.schedule_plan'))) && !noPush);
  }
}

/*
 * ⚠️ A WALL PANEL FOLLOWS ITS WALL'S SCHEDULES ONLY, in the wall's one timezone. A schedule on
 * a single panel switched that panel alone and tore the picture across the wall, and panels
 * reporting different zones would switch an hour apart. Every member reading the same rows on
 * the same clock is what keeps the wall one picture. (A wall member is in no group: joining a
 * wall removes it from its groups.)
 *
 * Returned in precedence order (device beats group, then priority, then oldest): the FIRST active
 * one wins. `device` needs id and wall_id.
 */
function schedulesForDevice(device) {
  const wallId = device.wall_id && hasWallSchedules() ? device.wall_id : null;
  return wallId
    ? db.prepare(`SELECT s.* FROM schedules s WHERE s.enabled = 1 AND s.wall_id = ?
        ORDER BY s.priority DESC, s.created_at ASC`).all(wallId)
    : db.prepare(`
    SELECT s.*
    FROM schedules s
    WHERE s.enabled = 1
      AND (
        s.device_id = ?
        OR s.group_id IN (
          SELECT group_id FROM device_group_members WHERE device_id = ?
        )
      )
    ORDER BY
      CASE WHEN s.device_id IS NOT NULL THEN 1 ELSE 0 END DESC,
      s.priority DESC,
      s.created_at ASC
  `).all(device.id, device.id);
}

/** The zone a device's schedules are evaluated in: its wall's clock on a wall, else its own. */
function scheduleClockTz(device) {
  const wallId = device.wall_id && hasWallSchedules() ? device.wall_id : null;
  return wallId ? wallClockTz(wallId, device) : deviceTz(device);
}

/** The winning schedule at `now`, or undefined: the first active one in precedence order. */
function pickActiveSchedule(schedules, now, tz) {
  return schedules.find(s => isScheduleActiveNow(s, now, tz));
}

// #74/#75 Part B: device-level schedules are evaluated in the DEVICE's effective
// timezone, not the server's. We reuse the canonical UTC->local conversion
// (_localParts from schedule-eval.js) - no second conversion path. start_time/end_time
// are stored as device-local wall-clock datetimes, so we compare them to a device-local
// "now". tz === null (no override AND no reported zone) falls back to the server clock,
// preserving the pre-existing behaviour for un-migrated / non-reporting devices.
// The wall's clock: its leader's zone, else the oldest member that reports one (routes/schedules
// wallTz, same rule), else this panel's own.
function wallClockTz(wallId, device) {
  const wall = db.prepare('SELECT leader_device_id FROM video_walls WHERE id = ?').get(wallId);
  const leader = wall && wall.leader_device_id ? db.prepare('SELECT * FROM devices WHERE id = ?').get(wall.leader_device_id) : null;
  if (leader && deviceTz(leader)) return deviceTz(leader);
  const m = db.prepare(`SELECT d.* FROM devices d JOIN video_wall_devices v ON v.device_id = d.id
    WHERE v.wall_id = ? AND COALESCE(NULLIF(d.timezone, 'UTC'), d.reported_timezone) IS NOT NULL ORDER BY d.created_at LIMIT 1`).get(wallId);
  return (m && deviceTz(m)) || deviceTz(device);
}
let _hasWallSchedules = null;
function hasWallSchedules() {
  if (_hasWallSchedules === null) _hasWallSchedules = db.prepare('PRAGMA table_info(schedules)').all().some((c) => c.name === 'wall_id');
  return _hasWallSchedules;
}

function deviceTz(device) {
  const override = (device.timezone && device.timezone !== 'UTC') ? device.timezone : null;
  return override || device.reported_timezone || null;
}

// #12 scheduled reboot: resolve the device's effective nightly-reboot time. A device's
// own reboot_schedule wins; otherwise the first group it belongs to that sets one. null = off.
function effectiveRebootSchedule(device) {
  if (device.reboot_schedule) return device.reboot_schedule;
  const row = db.prepare(`
    SELECT g.reboot_schedule
    FROM device_groups g
    JOIN device_group_members m ON m.group_id = g.id
    WHERE m.device_id = ? AND g.reboot_schedule IS NOT NULL AND g.reboot_schedule != ''
    ORDER BY g.created_at ASC
    LIMIT 1
  `).get(device.id);
  return row?.reboot_schedule || null;
}

// Fires at most once per device-local day. The 5-minute catch window makes the fire
// robust to 60s-tick drift (a tick that lands at :59 then :59 next minute never skips the
// target minute). reboot_last_date (device-local YYYY-MM-DD) is the once-per-day guard.
const REBOOT_WINDOW_MIN = 5;

// Pure decision: given a "HH:MM" schedule, the device-local `now`, the device's tz, and the
// last fired date, return { due, today }. `today` is the device-local YYYY-MM-DD to stamp on
// fire. Extracted so it's unit-testable with no DB / socket. Invalid/off schedule -> not due.
function rebootDue(schedule, tz, now, lastDate) {
  if (!schedule) return { due: false, today: null };
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(schedule).trim());
  if (!m) return { due: false, today: null };
  const schedMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  if (schedMin > 1439) return { due: false, today: null };

  const L = localParts(now, tz);
  const p2 = (n) => (n < 10 ? '0' : '') + n;
  const today = `${L.y}-${p2(L.mo)}-${p2(L.day)}`;
  const inWindow = L.min >= schedMin && L.min < schedMin + REBOOT_WINDOW_MIN;
  return { due: inWindow && lastDate !== today, today };
}

function maybeRebootDevice(device, now, deviceNs) {
  const { due, today } = rebootDue(effectiveRebootSchedule(device), deviceTz(device), now, device.reboot_last_date);
  if (!due) return;
  // A nightly reboot can be scheduled on a group, and a group holds browser tabs. Sending it
  // anyway was harmless in itself, but the log line below then claimed a reboot had fired every
  // night for a display that cannot reboot — which is what someone reads when they are trying to
  // work out why a panel never came back.
  if (!playerCapabilities.supports(device, 'system.reboot')) return;
  db.prepare('UPDATE devices SET reboot_last_date = ? WHERE id = ?').run(today, device.id);
  if (device.client_type === 'embedded') {
    // An embedded panel has no socket: it polls, and picks the reboot up as X-ST-Command on its next
    // call. Queued for as long as it may be asleep (command-queue ttlForDevice). Every other player
    // keeps the direct emit, unchanged — queueing for them would fire a missed nightly reboot later
    // when the screen reconnects.
    try {
      const queue = require('../lib/command-queue');
      queue.queueCommand(device.id, 'reboot', { scheduled: true }, { ttlMs: queue.ttlForDevice(device) });
    } catch { /* best effort */ }
  } else {
    deviceNs.to(device.id).emit('device:command', { type: 'reboot', payload: { scheduled: true } });
  }
  console.log(`[reboot] scheduled reboot fired for device ${device.id} (${device.name || 'unnamed'}) at local ${today}`);
}

/*
 * OS updates on a schedule: at the screen's maintenance time (its own os_update_time, else its
 * group's, else the workspace default, else 03:00, device-local), once per local day, a screen whose policy installs updates
 * and whose latest health report has something to install for that policy gets an os_update
 * command. The player hands it to its root helper, which installs and reboots only if needed.
 * Only a connected screen: a missed night waits for the next one rather than firing on reconnect
 * in the middle of the day.
 */
function maybeOsUpdateDevice(device, now, deviceNs) {
  if (device.status !== 'online') return false;
  const health = require('../lib/device-health');
  const eff = health.effectiveOsUpdate(db, device);
  if (eff.policy === 'notify') return false;
  const { due, today } = rebootDue(eff.time, deviceTz(device), now, device.os_update_last_date);
  if (!due) return false;
  if (!playerCapabilities.supports(device, 'system.os_update')) return false;
  db.prepare('UPDATE devices SET os_update_last_date = ? WHERE id = ?').run(today, device.id);
  const cmd = health.osUpdateCommand(eff.policy, health.parseStored(device.os_health), device.os_health_at);
  if (!cmd) return false;
  const osUpdate = { type: 'os_update', payload: { mode: cmd.mode, reboot: true, scheduled: true } };
  require('../lib/content-signing').sendCommand(device.id, osUpdate.type, osUpdate.payload, (x) => deviceNs.to(device.id).emit('device:command', { ...osUpdate, ...x }));
  console.log(`[os-update] ${cmd.mode} updates sent to device ${device.id} (${device.name || 'unnamed'}) at local ${today}`);
  return true;
}

function localStamp(parts) {
  const p2 = (n) => (n < 10 ? '0' : '') + n;
  const hh = Math.floor(parts.min / 60), mm = parts.min % 60;
  return `${parts.y}-${p2(parts.mo)}-${p2(parts.day)}T${p2(hh)}:${p2(mm)}`;
}

/*
 * `tz` is the SCREEN's clock (scheduleClockTz). A schedule pinned to its own zone (an API caller sent
 * one: lib/device-timezone pinnedScheduleTz) is read on that zone's clock instead, so its
 * start/end are wall clock there whatever zone the screen is in.
 */
function isScheduleActiveNow(schedule, now, tz) {
  const own = pinnedScheduleTz(schedule);
  return isScheduleActiveAt(schedule, localParts(now, own || tz));
}

// One memoised clock per pinned zone (lib/local-clock), bounded: zones are few.
const _pinnedClocks = new Map();
function pinnedClock(tz) {
  let c = _pinnedClocks.get(tz);
  if (!c) {
    if (_pinnedClocks.size > 64) _pinnedClocks.clear();
    c = makeClock(tz);
    _pinnedClocks.set(tz, c);
  }
  return c;
}

/*
 * The local parts a schedule is judged on: `L` (the screen's clock at `ms`) unless the schedule is
 * pinned to its own zone, then that zone's clock at the same instant. Without `ms` there is no
 * instant to re-read, so L is used as given (isScheduleActiveNow resolves the right zone itself).
 */
function scheduleLocalParts(schedule, L, ms) {
  const own = pinnedScheduleTz(schedule);
  if (!own || ms === undefined || ms === null) return L;
  return pinnedClock(own)(Number(ms));
}

/*
 * The same decision from already-resolved local parts. Split out so the preview timeline
 * (lib/device-simulate.js) can sweep a fortnight minute by minute without a fresh Intl formatter
 * per schedule per minute; isScheduleActiveNow above is exactly this after one _localParts.
 */
function isScheduleActiveAt(schedule, L, ms) {
  L = scheduleLocalParts(schedule, L, ms);
  const nowStamp = localStamp(L);                   // device-local "YYYY-MM-DDTHH:MM"
  const startStamp = String(schedule.start_time).slice(0, 16);
  const endStamp = String(schedule.end_time).slice(0, 16);

  if (!schedule.recurrence) {
    return nowStamp >= startStamp && nowStamp <= endStamp;
  }

  const rule = parseSimpleRRule(schedule.recurrence);
  if (!rule) return nowStamp >= startStamp && nowStamp <= endStamp;

  // Known recurrence kinds use occurrence-anchored, half-open semantics. An
  // unknown stored rule deliberately falls through to the legacy evaluator
  // below rather than becoming a silent fleet-wide behavior change.
  const corrected = require('../lib/schedule-recurrence').evaluateKnown(schedule, L, rule);
  if (corrected !== null) return corrected;

  // The DATE window. A recurring schedule was previously compared on weekday and HH:MM alone, with
  // the date component dropped entirely — so it was live before its start date and, more visibly,
  // carried on forever after its end date. A campaign set to finish on the 1st was still switching
  // screens weeks later, while the calendar (which does read recurrence_end) showed it as stopped.
  // The end date is offered on the form; it has to mean something.
  const nowDate = nowStamp.slice(0, 10);
  if (nowDate < startStamp.slice(0, 10)) return false;                  // has not begun yet
  if (schedule.recurrence_end) {
    // Inclusive: an end date of the 5th means the 5th still runs, to its normal end time.
    if (nowDate > String(schedule.recurrence_end).slice(0, 10)) return false;
  }

  // Day-of-week in the device's local zone.
  if (rule.byDay && !rule.byDay.includes(L.dow)) return false;

  // Day-of-month, for FREQ=MONTHLY. This function never branched on FREQ, so a monthly rule had
  // no filter at all and played EVERY day, while the calendar (routes/schedules.js expandSchedule,
  // which does check the day-of-month) drew it once a month. The dashboard now offers Monthly, so
  // the two have to agree; this is the same comparison the calendar makes. BYDAY-less on purpose:
  // an nth-weekday form ("1MO") is dropped by both parsers and is not offered anywhere.
  if (rule.freq === 'MONTHLY' && L.day !== Number(startStamp.slice(8, 10))) return false;

  // Time-of-day window in the device's local zone (HH:MM string compare).
  const nowHM = nowStamp.slice(11), startHM = startStamp.slice(11), endHM = endStamp.slice(11);
  return nowHM >= startHM && nowHM <= endHM;
}

function parseSimpleRRule(rrule) {
  if (!rrule) return null;
  const parts = rrule.split(';');
  const rule = {};
  const dayMap = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
  for (const part of parts) {
    const [key, val] = part.split('=');
    // A key with no value ("BYDAY", a stray ";") says nothing. It is skipped rather than read:
    // this string is stored as the client sent it, and `val.split` on undefined took the tick down.
    if (val === undefined) continue;   // an empty value ("BYDAY=") is still read: no days, so never active
    if (key === 'FREQ') rule.freq = val;
    if (key === 'BYDAY') rule.byDay = val.split(',').map(d => dayMap[d]).filter(d => d !== undefined);
    if (key === 'INTERVAL') rule.interval = parseInt(val);
  }
  return rule;
}

function pushPlaylistToDevice(deviceId, deviceNs) {
  // Use the single-source buildPlaylistPayload from deviceSocket
  const { buildPlaylistPayload } = require('../ws/deviceSocket');
  const commandQueue = require('../lib/command-queue');
  commandQueue.queueOrEmitPlaylistUpdate(deviceNs, deviceId, buildPlaylistPayload);
}

// evaluateSchedules is exported for tests: it is the whole of the scheduler's effect on what a
// screen plays, and the columns it writes are the difference between a revertible override and the
// permanent stranding the in-memory Map used to cause. Untested, that distinction is a comment.
module.exports = { startScheduler, msToNextTick, pushPlaylistToDevice, rebootDue, evaluateSchedules, maybeOsUpdateDevice };
// Exported for testing: whether a schedule is live right now is the single decision this service
// exists to make, and it should be checkable without a ticking timer.
module.exports.isScheduleActiveNow = isScheduleActiveNow;
// Shared with the preview-at-time simulator (lib/device-simulate.js) — see schedulesForDevice.
module.exports.isScheduleActiveAt = isScheduleActiveAt;
module.exports.scheduleLocalParts = scheduleLocalParts;
module.exports.pinnedClock = pinnedClock;
module.exports.schedulesForDevice = schedulesForDevice;
module.exports.scheduleClockTz = scheduleClockTz;
module.exports.pickActiveSchedule = pickActiveSchedule;
module.exports.parseSimpleRRule = parseSimpleRRule;
