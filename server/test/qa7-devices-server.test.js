'use strict';

/*
 * QA pass 7 devices agent, the server half:
 *
 *  - devices-p7-5: a device with no workspace (unpaired) records no offline backfill. A Tizen TV that
 *    was reset or pointed at another server replayed its OLD pairing's backlog on its first
 *    registration, before a code was entered: rows with workspace_id null, timed before the device
 *    existed. The batch is acked (the player drops it) and nothing is written.
 *  - alert naming: the CAP card item carries the headline of the alert it shows first
 *    (alert_headline), which every player names the play row from.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa7-devices-' + crypto.randomBytes(4).toString('hex'));
process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const feeds = require('../lib/cap/feeds');

const uid = (p) => p + '-' + crypto.randomBytes(4).toString('hex');
const now = () => Math.floor(Date.now() / 1000);

function mkDevice(workspaceId) {
  const id = uid('d');
  db.prepare('INSERT INTO devices (id, name, workspace_id, pairing_code) VALUES (?, ?, ?, ?)').run(id, 'tv ' + id, workspaceId, crypto.randomUUID().slice(0, 6));
  return id;
}
function mkWorkspace() {
  const u = uid('u');
  db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(u, u + '@t.local', 'T');
  const org = uid('org');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'Org', u);
  const w = uid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name, created_by) VALUES (?, ?, ?, ?)').run(w, org, 'W', u);
  return w;
}
function backfill(deviceId) {
  const replies = [];
  const ctx = { reply: (ev, p) => replies.push([ev, p]), session: {} };
  const plays = [1, 2, 3].map((i) => ({ content_name: 'qa' + i + '.mp4', started_at: now() - 7200 + i * 60, ended_at: now() - 7200 + i * 60 + 30, completed: true, client_event_id: uid('e') }));
  setupDeviceSocket.applyPlayerEvent('play-event', deviceId, { device_id: deviceId, event: 'play_offline', plays }, ctx);
  replies.ids = plays.map((p) => p.client_event_id);
  return replies;
}
const rows = (deviceId) => db.prepare('SELECT COUNT(*) AS n FROM play_logs WHERE device_id = ?').get(deviceId).n;

test('devices-p7-5: an unpaired device (no workspace) gets its backfill acked and written nowhere', () => {
  const dev = mkDevice(null);
  const replies = backfill(dev);
  assert.equal(rows(dev), 0, 'no play_logs row for a device with no workspace');
  assert.deepEqual([...replies], [['device:play-offline-ack', { received: 3, written: 0, rejected: 3, unpaired: true, ids: replies.ids }]],
    'acked, naming every id, so the player drops the batch');
});

test('devices-p7-5: a paired device still has its backfill written (control)', () => {
  const dev = mkDevice(mkWorkspace());
  const replies = backfill(dev);
  assert.equal(rows(dev), 3);
  assert.equal(replies[0][0], 'device:play-offline-ack');
  assert.equal(replies[0][1].written, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM play_logs WHERE device_id = ? AND workspace_id IS NULL').get(dev).n, 0, 'every row has its workspace');
});

test('alert naming: the card carries the headline of the alert it shows first, else none', () => {
  const feed = { widget_id: 'w', name: 'Emergency alert (dashboard)' };
  const card = feeds.cardItem(feed, [{ headline: '  Fire drill in progress  ', severity: 'Extreme' }, { headline: 'Other', severity: 'Minor' }]);
  assert.equal(card.alert_headline, 'Fire drill in progress');
  assert.equal(card.widget_name, 'Emergency alert: Emergency alert (dashboard)', 'widget_name is unchanged (older players)');
  assert.equal(card.interrupt, true);
  assert.equal(feeds.cardItem(feed, [{ headline: '', description: 'Shelter in place' }]).alert_headline, null, 'no headline: none');
  assert.equal(feeds.cardItem(feed).alert_headline, null, 'no alerts given: none');
  assert.equal(feeds.cardItem(feed, [{ headline: 'x'.repeat(600) }]).alert_headline.length, 200, 'bounded');
});
