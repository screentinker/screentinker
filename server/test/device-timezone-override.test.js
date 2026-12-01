'use strict';

// The operator's schedule-zone override, as the device PATCH stores it. It used to be written as sent:
// a typo or a non-zone string was saved, then reached every player's schedule evaluation.
// Empty means "use the screen's own zone", which is stored as the column default 'UTC'.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeOverride, effectiveDeviceTz } = require('../lib/device-timezone');

test('a real IANA zone is stored as given', () => {
  assert.deepEqual(normalizeOverride('Europe/Berlin'), { ok: true, value: 'Europe/Berlin' });
  assert.deepEqual(normalizeOverride('America/New_York'), { ok: true, value: 'America/New_York' });
});

test('a zone is stored in its canonical spelling, since that string goes to every player', () => {
  assert.deepEqual(normalizeOverride('europe/berlin'), { ok: true, value: 'Europe/Berlin' });
  assert.deepEqual(normalizeOverride('AMERICA/NEW_YORK'), { ok: true, value: 'America/New_York' });
});

test('a raw offset is refused: it is not an IANA name and old player engines reject it', () => {
  assert.equal(normalizeOverride('+05:30').ok, false);
  assert.equal(normalizeOverride('-08:00').ok, false);
});

test('an explicit UTC is a real choice, stored as Etc/UTC; only the exact string UTC means unset', () => {
  for (const z of ['Etc/UTC', 'utc', 'GMT', 'Etc/Universal']) {
    assert.deepEqual(normalizeOverride(z), { ok: true, value: 'Etc/UTC' }, z);
  }
  assert.deepEqual(normalizeOverride('UTC'), { ok: true, value: 'UTC' });
  // Etc/UTC wins over the reported zone; the unset marker does not.
  assert.equal(effectiveDeviceTz({ timezone: 'Etc/UTC', reported_timezone: 'Europe/Berlin' }), 'Etc/UTC');
  assert.equal(effectiveDeviceTz({ timezone: 'UTC', reported_timezone: 'Europe/Berlin' }), 'Europe/Berlin');
});

test('empty or null clears the override to the column default, which means "unset"', () => {
  assert.deepEqual(normalizeOverride(''), { ok: true, value: 'UTC' });
  assert.deepEqual(normalizeOverride(null), { ok: true, value: 'UTC' });
  // Cleared means the screen's own reported zone is used.
  assert.equal(effectiveDeviceTz({ timezone: normalizeOverride('').value, reported_timezone: 'Europe/Berlin' }), 'Europe/Berlin');
});

test('a zone the server does not know is refused', () => {
  assert.equal(normalizeOverride('Mars/Olympus_Mons').ok, false);
  assert.equal(normalizeOverride('Berlin').ok, false);
  assert.equal(normalizeOverride('Europe/Berlin; DROP TABLE devices').ok, false);
});

test('a non-string or an absurdly long value is refused', () => {
  assert.equal(normalizeOverride(42).ok, false);
  assert.equal(normalizeOverride({ zone: 'Europe/Berlin' }).ok, false);
  assert.equal(normalizeOverride('Europe/' + 'a'.repeat(80)).ok, false);
});

test('a zone the player reports is kept only when it is a real zone', () => {
  const { reportedZone } = require('../lib/device-timezone');
  assert.equal(reportedZone('Europe/Berlin'), 'Europe/Berlin');
  assert.equal(reportedZone('UTC'), 'UTC');
  assert.equal(reportedZone('Mars/Olympus_Mons'), null);
  assert.equal(reportedZone("Europe/Berlin'); alert(1)//"), null);
  assert.equal(reportedZone(''), null);
  assert.equal(reportedZone(undefined), null);
  assert.equal(reportedZone(42), null);
  assert.equal(reportedZone('Europe/' + 'a'.repeat(80)), null);
});
