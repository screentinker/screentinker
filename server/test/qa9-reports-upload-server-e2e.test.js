'use strict';

/*
 * QA pass 9 friction that needs a real server:
 *   - Reports > Top content and the proof-of-play CSV listed a campaign's layout step as a played
 *     content item ("Lecture hall entrance 7" next to the clips). The step row is not content; its
 *     zones' items are what is counted (the CSV keeps it with ?include_layouts=1).
 *   - A file over the size limit: a self-hosted server's admin is told the limit is MAX_FILE_SIZE.
 *   - An MPEG-2 .mpg is accepted (and converted for screens); a WMV is refused with the formats
 *     that are accepted and the advice to convert to H.264 MP4.
 *
 * Needs no browser; uses the e2e helper's real server.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { startServer } = require('./helpers/web-player-e2e');

let srv;
before(async () => { srv = await startServer('qa9-reports', { MAX_FILE_SIZE: String(64 * 1024) }); });
after(() => { if (srv) srv.stop(); });

const dbw = () => new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
async function raw(method, p, { body, form } = {}) {
  const r = await fetch(srv.base + '/api' + p, { method, headers: { Authorization: 'Bearer ' + srv.token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}

test('Top content and the CSV count a layout step\'s zone items, not the layout itself', async () => {
  const d = (await srv.api('POST', '/devices/web-player', { name: 'Lecture hall B12 entrance' })).device;
  const L = await srv.api('POST', '/layouts', { name: 'Lecture hall entrance', zones: [
    { name: 'Video', x_percent: 0, y_percent: 0, width_percent: 60, height_percent: 100 },
    { name: 'Timetable', x_percent: 60, y_percent: 0, width_percent: 40, height_percent: 100 }] });
  const zone = L.zones.find((z) => z.name === 'Video').id;
  const db = dbw();
  try {
    const ws = db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(d.id).workspace_id;
    const t0 = Math.floor(Date.now() / 1000) - 600;
    const ins = db.prepare(`INSERT INTO play_logs (device_id, content_id, zone_id, content_name, started_at, ended_at, duration_sec, completed, trigger_type, workspace_id, layout_id)
                            VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`);
    for (let i = 0; i < 3; i++) {
      ins.run(d.id, null, null, 'Lecture hall entrance', t0 + i * 60, t0 + i * 60 + 57, 57, 'layout', ws, L.id);
      ins.run(d.id, null, zone, 'promo_red.mp4', t0 + i * 60, t0 + i * 60 + 30, 30, 'playlist', ws, L.id);
    }
  } finally { db.close(); }
  const s = await srv.api('GET', '/reports/summary');
  const names = s.by_content.map((c) => c.content_name);
  assert.ok(names.includes('promo_red.mp4'), JSON.stringify(s.by_content));
  assert.ok(!names.includes('Lecture hall entrance'), 'the layout is not a content row: ' + JSON.stringify(s.by_content));
  assert.equal(s.overall.total_plays, 3, 'the zone item plays only');
  const csv = (await raw('GET', '/reports/export')).body;
  assert.ok(!/"Lecture hall entrance","Lecture hall entrance"|^"[^"]*","Lecture hall entrance"/m.test(csv), csv);
  assert.equal(csv.trim().split('\n').length, 4, 'header + three zone plays: ' + csv);
  assert.match(csv, /"promo_red\.mp4".*"Lecture hall entrance","Video"/);
  const all = (await raw('GET', '/reports/export?include_layouts=1')).body;
  assert.equal(all.trim().split('\n').length, 7, 'include_layouts=1 keeps the step rows');
});

test('the size limit tells a self-hosted admin about MAX_FILE_SIZE, on both upload paths', async () => {
  const s = await raw('POST', '/content/uploads', { body: { filename: 'big.mp4', size: 4 * 1024 * 1024 * 1024 } });
  assert.equal(s.status, 413);
  assert.match(s.body.error, /larger than the 0 MB limit|larger than the \d+ (MB|GB) limit/);
  assert.match(s.body.error, /MAX_FILE_SIZE/);
  assert.equal(s.body.max_bytes, 64 * 1024);
  const fd = new FormData();
  fd.append('file', new Blob([crypto.randomBytes(128 * 1024)], { type: 'video/mp4' }), 'big.mp4');
  const m = await raw('POST', '/content', { form: fd });
  assert.equal(m.status, 400);
  assert.match(m.body.error, /MAX_FILE_SIZE=5GB/);
});

test('an MPEG-2 .mpg is accepted as a video; a WMV is refused with the accepted formats', async () => {
  const f = path.join(srv.dataDir + '-clip.mpg');
  let made = false;
  try {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:size=64x48:rate=10', '-t', '1', '-c:v', 'mpeg2video', '-f', 'mpeg', f], { stdio: 'pipe' });
    made = true;
  } catch { /* no ffmpeg: the sniff test covers the bytes */ }
  if (made) {
    const fd = new FormData();
    fd.append('file', new Blob([require('node:fs').readFileSync(f)], { type: 'video/mpeg' }), 'mpeg2_clip.mpg');
    const r = await raw('POST', '/content', { form: fd });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const c = Array.isArray(r.body) ? r.body[0] : r.body;
    assert.equal(c.mime_type, 'video/mpeg');
    assert.match(c.filepath, /\.mpg$/);
    assert.equal(c.video_codec, 'mpeg2video');
    const st = await srv.api('GET', `/content/${c.id}/tv-copies`);
    assert.equal(st.everywhere, true, 'screens play its H.264 copy');
  }
  const fd = new FormData();
  fd.append('file', new Blob([Buffer.from('0&²u\u008efÏ\u0011¦Ù\u0000ª\u0000bÎl' + 'x'.repeat(200), 'latin1')], { type: 'video/x-ms-wmv' }), 'lecture.wmv');
  const w = await raw('POST', '/content', { form: fd });
  assert.equal(w.status, 400);
  assert.match(w.body.error, /^Unsupported video format \(lecture\.wmv\)\. Videos can be MP4, WebM, MOV, MKV, AVI or MPEG files; convert this one to an H\.264 MP4 and upload that\. Nothing in this upload was added\.$/);
});
