'use strict';

/*
 * strftime('%s','now') returns TEXT, and SQLite orders every INTEGER below every TEXT. A bare
 * INTEGER column compared to it is converted (column affinity), but an EXPRESSION is not:
 *   - lib/cloud-folders.js tick(): `last_sync_at + interval_min * 60 <= strftime(...)` was always
 *     true, so every SharePoint / Google Drive folder synced every minute whatever its interval
 *   - `MAX(updated_at + 1, strftime(...))` always picked the TEXT "now", so a widget revision bumped
 *     twice in one second (or one already ahead of the clock) did not advance, and screens kept
 *     the old card
 * The fix is CAST(strftime('%s','now') AS INTEGER) wherever "now" meets an expression.
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-sqlnow-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const folders = require('../lib/cloud-folders');
const slugRefs = require('../lib/data-sources/slug-refs');

const O = 'o-sqlnow', WS = 'ws-sqlnow', U = 'u-sqlnow';
const now = () => Math.floor(Date.now() / 1000);

before(() => {
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'sqlnow@t.local', 'x', 'user')").run(U);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(O, 'Now Org', U);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS, O, 'Now');
});

function addFolder(id, { lastSyncAgo = null, intervalMin = 15, leaseAhead = null } = {}) {
  db.prepare(`INSERT INTO cloud_folders (id, workspace_id, organization_id, user_id, provider, name, share_url, drive_id, item_id,
      interval_min, enabled, last_sync_at, sync_lease_until) VALUES (?, ?, ?, ?, 'm365', ?, 'https://x.sharepoint.com/x', 'd', 'i', ?, 1, ?, ?)`)
    .run(id, WS, O, U, id, intervalMin, lastSyncAgo == null ? null : now() - lastSyncAgo, leaseAhead == null ? null : now() + leaseAhead);
}
const leaseOf = (id) => db.prepare('SELECT sync_lease_until FROM cloud_folders WHERE id = ?').get(id).sync_lease_until;

test('the poller honours each folder\'s interval', async () => {
  addFolder('cf-fresh', { lastSyncAgo: 10, intervalMin: 15 });         // synced 10 s ago: not due
  addFolder('cf-stale', { lastSyncAgo: 16 * 60, intervalMin: 15 });    // synced 16 min ago: due
  addFolder('cf-never');                                               // never synced: due
  addFolder('cf-leased', { lastSyncAgo: 16 * 60, leaseAhead: 300 });   // due, but another node holds it
  const ran = (id) => db.prepare('SELECT enabled FROM cloud_folders WHERE id = ?').get(id).enabled === 0;

  // A sync that starts finds its creator is no workspace member and pauses the folder (enabled = 0),
  // which is how the test sees which folders tick() started. A folder it skipped stays enabled.
  folders.tick();
  for (let i = 0; i < 100 && !(ran('cf-stale') && ran('cf-never')); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(ran('cf-fresh'), false, 'a folder synced 10 s ago with a 15 min interval is not due');
  assert.equal(ran('cf-stale'), true, 'a folder synced 16 min ago is due');
  assert.equal(ran('cf-never'), true, 'a folder never synced is due');
  assert.equal(ran('cf-leased'), false, 'a folder another node is syncing is left alone');
  for (const id of ['cf-stale', 'cf-never']) assert.equal(leaseOf(id), null, 'and its lease is released');
});

test('a widget revision bump always advances, even ahead of the clock', () => {
  const id = 'w-sqlnow';
  const ahead = now() + 100;   // e.g. bumped many times this second, or written by a node whose clock is ahead
  db.prepare(`INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, updated_at)
    VALUES (?, ?, ?, 'text', 'Now', ?, ?)`).run(id, U, WS, JSON.stringify({ text: '{{ds:old.title}}' }), ahead);
  assert.deepEqual(slugRefs.rewriteReferences(WS, 'old', 'new'), [id]);
  const row = db.prepare('SELECT updated_at, typeof(updated_at) t FROM widgets WHERE id = ?').get(id);
  assert.equal(row.updated_at, ahead + 1, 'MAX(updated_at + 1, now) picks updated_at + 1 when it is later');
  assert.equal(row.t, 'integer');
  assert.deepEqual(slugRefs.rewriteReferences(WS, 'new', 'newer'), [id]);
  assert.equal(db.prepare('SELECT updated_at FROM widgets WHERE id = ?').get(id).updated_at, ahead + 2, 'and again');
});

test('no MAX()/MIN() mixes a column with an un-cast strftime("%s","now")', () => {
  // A static guard for the class: MAX(int, TEXT) is always the TEXT. Every other "now" comparison
  // in the server is either a bare INTEGER column (affinity converts) or arithmetic (numeric).
  const root = path.join(__dirname, '..');
  const bad = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith('.js')) {
        fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
          if (/\b(MAX|MIN)\([^;]*strftime\(\\?'%s\\?',\s*\\?'now\\?'\)/i.test(line.replace(/CAST\(strftime\(\\?'%s\\?',\s*\\?'now\\?'\) AS INTEGER\)/gi, ''))) {
            bad.push(`${path.relative(root, p)}:${i + 1}`);
          }
        });
      }
    }
  };
  for (const d of ['lib', 'routes', 'services']) walk(path.join(root, d));
  assert.deepEqual(bad, []);
});
