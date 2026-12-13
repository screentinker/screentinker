'use strict';

/*
 * The MCP server: the tool catalogue, the JSON-RPC layer, and the boundary between them and the API.
 *
 * ⚠️ THE PROPERTY THAT MATTERS: this is a CLIENT of our own public API, never a second implementation
 * of it. Every tool maps to an HTTP call carrying the caller's own token, so bearerAuth,
 * resolveTenancy, tokenScopeGate and the replica proxy all apply to an agent exactly as they apply to
 * curl. The day someone "optimises" a tool by calling the database directly, the permission model has
 * been forked and one copy will drift. That is asserted here at the source level, because it is the
 * kind of change that looks like a speedup in review.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tools = require('../lib/mcp/tools');
const protocol = require('../lib/mcp/protocol');

const ROUTE_SRC = fs.readFileSync(path.join(__dirname, '..', 'routes', 'mcp.js'), 'utf8');
const TOOLS_SRC = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mcp', 'tools.js'), 'utf8');

// ───────────────────────────── the catalogue ─────────────────────────────

test('every tool is well formed and describes what it is FOR', () => {
  const names = new Set();
  for (const t of tools.TOOLS) {
    assert.match(t.name, /^[a-z][a-z0-9_]*$/, `tool name not snake_case: ${t.name}`);
    assert.ok(!names.has(t.name), `duplicate tool name: ${t.name}`);
    names.add(t.name);
    assert.ok(['read', 'write', 'full'].includes(t.scope), `${t.name} has no valid scope`);
    // The description is the entire basis on which a model picks a tool.
    assert.ok(t.description.length > 30, `${t.name} needs a real description`);
    assert.equal(t.input.type, 'object');
    assert.ok(t.call && t.call.method && t.call.path, `${t.name} has no API call`);
    for (const r of t.input.required || []) {
      assert.ok(t.input.properties[r], `${t.name} requires "${r}" but does not declare it`);
    }
  }
});

test('the catalogue stays small enough for a model to choose from', () => {
  /*
   * The spec has 133 operations. Wrapping all of them would be a worse product: an agent's ability to
   * pick the right tool degrades badly past a few dozen, so a complete catalogue is a catalogue
   * nobody can use. This is a deliberate ceiling, not an accident of how far I got.
   */
  assert.ok(tools.TOOLS.length <= 30,
    `${tools.TOOLS.length} tools — curate rather than grow this past 30`);
  assert.ok(tools.TOOLS.length >= 15, 'too few to be useful');
});

test('⚠️ a read token is never SHOWN a tool that writes', () => {
  const read = tools.manifest('read');
  assert.ok(read.length > 0);
  for (const t of read) {
    assert.equal(t.annotations.readOnlyHint, true, `${t.name} is listed for a read token but writes`);
  }
  // A write token sees strictly more, and `full` strictly more again.
  assert.ok(tools.toolsForScope('write').length > tools.toolsForScope('read').length);
  assert.ok(tools.toolsForScope('full').length > tools.toolsForScope('write').length);
  // An unknown or absent scope gets nothing at all rather than everything.
  for (const bad of ['admin', '', null, undefined, 'FULL']) {
    assert.equal(tools.toolsForScope(bad).length, 0, `scope ${JSON.stringify(bad)} must see no tools`);
  }
});

test('destructive tools require the widest scope', () => {
  // Deleting something because a model misread a sentence is the failure people actually fear.
  for (const t of tools.TOOLS) {
    if (t.call.method === 'DELETE') {
      assert.equal(t.scope, 'full', `${t.name} deletes and must require 'full'`);
    }
  }
});

test('path parameters are URL-encoded', () => {
  // Ids arrive from a model, which means they can be anything. An unencoded one containing a slash
  // addresses a different endpoint than the catalogue says this tool calls.
  const req = tools.toRequest(tools.byName('get_display'), { display_id: 'a/b/../c' });
  assert.equal(req.path, '/api/devices/a%2Fb%2F..%2Fc');
  assert.ok(!req.path.includes('/..'));
});

test('a missing required path argument is refused before any request is made', () => {
  assert.throws(() => tools.toRequest(tools.byName('get_display'), {}), /missing required argument/);
  assert.throws(() => tools.toRequest(tools.byName('get_display'), { display_id: '' }), /missing required argument/);
});

test('argument mapping only sends what the tool declares', () => {
  // A model will pass extra keys. Forwarding them verbatim would let it set fields the tool never
  // advertised — a mass-assignment hole opened by politeness.
  const req = tools.toRequest(tools.byName('rename_display'),
    { display_id: 'd1', name: 'Lobby', role: 'admin', user_id: 'someone-else' });
  assert.deepEqual(req.body, { name: 'Lobby' });
  assert.equal(req.path, '/api/devices/d1');
});

test('tool names and paths agree with the OpenAPI spec', () => {
  // The catalogue would be fiction if it called endpoints that do not exist. Compared against the
  // spec CI already lints, so this cannot silently rot.
  const spec = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'openapi.yaml'), 'utf8');
  const specPaths = new Set((spec.match(/^  (\/[^\s:]+):/gm) || []).map((l) => l.trim().replace(/:$/, '')));
  for (const t of tools.TOOLS) {
    // Tools call /api/x; the spec is rooted at /x.
    const templated = t.call.path.replace(/^\/api/, '').replace(/\{(\w+)\}/g, (_m, k) => {
      // Spec params are named for the resource (…/{id}), tools for the argument (…/{display_id}).
      if (/^(display_id|playlist_id|group_id|content_id)$/.test(k)) return '{id}';
      if (k === 'item_id') return '{itemId}';
      return `{${k}}`;
    });
    assert.ok(specPaths.has(templated),
      `${t.name} calls ${t.call.path} (${templated}), which is not in openapi.yaml`);
  }
});

test('⚠️ every query parameter a tool sends EXISTS on that endpoint', () => {
  /*
   * THE BUG THIS WAS WRITTEN FOR. play_report sent `from`/`to`; /reports/summary takes `start`/`end`.
   * Unknown query parameters are not an error — they are ignored — so the endpoint returned its
   * DEFAULT 30-day window and the tool presented it as the answer to "what played in the first week
   * of September". A confidently wrong answer with no error anywhere, found only by running it
   * against real data and noticing the dates in the reply were not the dates asked for.
   *
   * The previous test checked that the PATH exists. A path can exist while every parameter sent to it
   * is silently discarded.
   */
  const spec = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'openapi.yaml'), 'utf8');

  // Query parameter names declared per path in the spec, across all its methods. Parsed as YAML
  // (not matched line by line), so the spec's formatting style does not matter; $refs to
  // components.parameters are followed.
  const doc = require('js-yaml').load(spec);
  const deref = (x) => (x && x.$ref ? x.$ref.replace(/^#\//, '').split('/').reduce((o, k) => (o ? o[k] : undefined), doc) : x);
  const paramsByPath = {};
  for (const [p, item] of Object.entries(doc.paths || {})) {
    const names = new Set();
    const lists = [item.parameters || []];
    for (const m of ['get', 'post', 'put', 'patch', 'delete']) if (item[m]) lists.push(item[m].parameters || []);
    for (const list of lists) for (const raw of list) { const prm = deref(raw); if (prm && prm.in === 'query') names.add(prm.name); }
    paramsByPath[p] = names;
  }

  const specPathOf = (toolPath) => toolPath.replace(/^\/api/, '').replace(/\{(\w+)\}/g, (_m, k) => {
    if (/^(display_id|playlist_id|group_id|content_id)$/.test(k)) return '{id}';
    if (k === 'item_id') return '{itemId}';
    return `{${k}}`;
  });

  for (const t of tools.TOOLS) {
    for (const q of t.call.query || []) {
      const sp = specPathOf(t.call.path);
      const known = paramsByPath[sp];
      assert.ok(known && known.has(q),
        `${t.name} sends ?${q} to ${sp}, which declares no such query parameter `
        + `(it declares: ${known ? [...known].join(', ') || 'none' : 'unknown path'}). `
        + 'An unknown parameter is IGNORED, not rejected.');
    }
  }
});

test('report tools translate the words a model uses into the endpoint\'s parameters', () => {
  // The arguments stay `from`/`to`/`days` because that is how the question is asked; the mapping is
  // what has to be right.
  const summary = tools.toRequest(tools.byName('play_report'), { from: '2026-09-01', to: '2026-09-07', display_id: 'd1' });
  assert.deepEqual(summary.query, { start: '2026-09-01', end: '2026-09-07', device_id: 'd1' });

  // `days` is converted to a window, because /reports/uptime has no `days` parameter at all.
  const week = tools.toRequest(tools.byName('uptime_report'), { days: 7 });
  assert.deepEqual(Object.keys(week.query).sort(), ['end', 'start']);
  const span = (new Date(week.query.end) - new Date(week.query.start)) / 86400000;
  assert.ok(Math.abs(span - 7) < 0.01, `expected a 7-day window, got ${span}`);
  // An explicit window wins over days.
  assert.equal(tools.toRequest(tools.byName('uptime_report'), { days: 30, from: '2026-09-01' }).query.start, '2026-09-01');
  // And a nonsense value falls back rather than producing an invalid range.
  assert.ok(tools.toRequest(tools.byName('uptime_report'), { days: 'lots' }).query.start);
});

test('⚠️ a playlist answer does not carry the playlist twice', () => {
  /*
   * The raw row ships `items` with every storage column AND `published_snapshot` plus
   * `published_structure`, which are serialised copies of the same playlist. On a one-item playlist
   * that measured 2,397 bytes for ~51 bytes of useful item detail, and both duplicates grow with the
   * item count. Worse than the waste: a model that reads the snapshot is reading the LAST PUBLISHED
   * version while being asked about the draft — the one distinction the tool instructions exist to
   * explain.
   */
  const row = {
    id: 'p1', name: 'Lobby — daytime', description: 'Reception deck', status: 'draft',
    playback_order: 'sequential', user_id: 'u1', workspace_id: 'w1',
    published_snapshot: JSON.stringify({ items: [{ filename: 'STALE.png' }] }),
    published_structure: { items: [{ id: 9 }] },
    items: [
      { id: 1, filename: 'promo.mp4', content_duration: 15, filepath: '/uploads/x', file_size: 90000, mime_type: 'video/mp4' },
      { id: 2, widget_id: 'w9', widget_name: 'Weather', duration_sec: 10, enabled: 0 },
      { id: 3, child_playlist_id: 'p2', child_playlist_name: 'Ward B — handover', duration_sec: 30 },
    ],
  };
  const out = tools.byName('get_playlist').shape(row, {});
  assert.equal(out.item_count, 3);
  assert.deepEqual(out.items.map((i) => i.name), ['promo.mp4', 'Weather', 'Ward B — handover']);
  assert.deepEqual(out.items.map((i) => i.kind), ['content', 'widget', 'playlist']);
  assert.equal(out.items[1].enabled, false, 'a disabled item must still say so');
  assert.equal(out.status, 'draft', 'draft vs published decides whether anyone can see the change');
  const json = JSON.stringify(out);
  for (const leak of ['published_snapshot', 'published_structure', 'STALE', 'filepath', '/uploads/', 'file_size', 'workspace_id']) {
    assert.ok(!json.includes(leak), `a playlist answer should not carry ${leak}`);
  }
  // Same shape is used by the tools that RETURN a playlist after changing it.
  for (const t of ['create_playlist', 'publish_playlist']) {
    assert.equal(typeof tools.byName(t).shape, 'function', `${t} must shape its answer`);
    assert.ok(!JSON.stringify(tools.byName(t).shape(row, {})).includes('STALE'));
  }
  // And a content row says what it is called, not where its bytes live.
  const c = tools.byName('add_media_url').shape(
    { id: 'c1', filename: 'Ward board', mime_type: 'video/mp4', duration_sec: null,
      remote_url: 'https://example.com/b', filepath: '/uploads/y', byte_digest: 'abc' }, {});
  assert.equal(c.name, 'Ward board');
  assert.equal(c.url, 'https://example.com/b');
  assert.ok(!('filepath' in c) && !('byte_digest' in c));
});

test('⚠️ no tool can hand a model a credential, shape or no shape', () => {
  /*
   * rename_display had no shape and answered with the raw device row: eighty columns including a
   * live settings_pin, the number the Esc-unpair gate depends on. get_display strips secrets and has
   * a test saying so, but that covered one tool out of twenty-one, and the next tool added without a
   * shape reopens the hole. So redaction is a property of the RESULT PATH, tested as one.
   */
  const row = {
    id: 'd1', name: 'Lobby', status: 'online',
    settings_pin: '4821', device_token: 'dt_live', claim_secret: 'cs_live',
    trigger_clear_all_token: 'tok_live', local_api_secret: 'las_live',
    password_hash: 'argon2id$...', totp_secret: 'JBSWY3DP', stripe_customer_id: 'cus_1',
    nested: { also: { settings_pin: '9999', keep: 'this' }, list: [{ device_token: 'x', ok: 1 }] },
  };
  const clean = tools.redact(row);
  const json = JSON.stringify(clean);
  for (const leak of ['4821', 'dt_live', 'cs_live', 'tok_live', 'las_live', 'argon2id', 'JBSWY3DP', 'cus_1', '9999']) {
    assert.ok(!json.includes(leak), `redact let ${leak} through`);
  }
  assert.equal(clean.name, 'Lobby', 'redaction must not eat the answer');
  assert.equal(clean.nested.also.keep, 'this', 'it has to walk nested objects');
  assert.equal(clean.nested.list[0].ok, 1, 'and arrays of objects');

  // ⚠️ The result path must actually CALL it. A redactor nothing invokes is decoration.
  assert.match(ROUTE_SRC, /tools\.redact\(shaped\)/,
    'routes/mcp.js must redact every tool result, not only the shaped ones');

  // One definition of "looks like a credential", shared with mesh replication.
  const repl = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mesh', 'replication.js'), 'utf8');
  assert.match(repl, /require\('\.\.\/secret-names'\)/,
    'replication must share the pattern, not keep a second copy of it');

  /*
   * ⚠️ THE UNION IS THE GUARD. Replication already decided which device and trigger columns are
   * secrets; two of them — pairing_code and enrol_key — do not look like secrets and a name-shape
   * test alone lets them through. Read that list and require every name on it to be caught here, so
   * adding a secret column for a replica also protects it from an agent.
   */
  const { isSecretName } = require('../lib/secret-names');
  const block = repl.match(/const BLOCKLIST = [\s\S]*?\n\}\);/);
  assert.ok(block, 'could not find replication BLOCKLIST to cross-check');
  const named = [...block[0].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  const cols = named.filter((n) => /token|secret|key|pin|code|hash|password/.test(n));
  assert.ok(cols.length >= 8, `expected a real blocklist, parsed ${cols.length} names`);
  for (const c of cols) {
    assert.ok(isSecretName(c), `replication treats ${c} as a secret but isSecretName does not`);
  }
});

test('⚠️ list_content names its items, and search matches something that exists', () => {
  /*
   * The shape projected c.name / c.type / c.duration. A content row has filename / mime_type /
   * duration_sec and has never had the other three, so every item came back as a bare id and
   * `search` - filtering on the same absent field - returned [] for every query. No error, no empty
   * -looking response: a well-formed empty list, which an agent reports as "your library is empty".
   *
   * Asserted against the SCHEMA, not against a handwritten row, so renaming the column in
   * database.js fails here instead of silently emptying the tool again.
   */
  const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'database.js'), 'utf8');
  for (const col of ['filename', 'mime_type', 'duration_sec']) {
    assert.ok(new RegExp(`\\b${col}\\b`).test(schema), `content.${col} should exist in the schema`);
  }
  const row = {
    id: 'c1', filename: 'evacuation-notice.png', mime_type: 'image/png',
    duration_sec: null, folder_id: null, filepath: '/uploads/x', byte_digest: 'deadbeef',
  };
  const [shaped] = tools.byName('list_content').shape([row], {});
  assert.equal(shaped.name, 'evacuation-notice.png');
  assert.equal(shaped.type, 'image/png');
  assert.ok(!('filepath' in shaped), 'storage paths are not a model\'s business');

  // The filter has to match on the field that actually holds the label.
  assert.equal(tools.byName('list_content').shape([row], { search: 'evacuation' }).length, 1);
  assert.equal(tools.byName('list_content').shape([row], { search: 'nope' }).length, 0);

  // A YouTube item is stored with its title (or "YouTube: <id>") in the same column.
  const [yt] = tools.byName('list_content').shape(
    [{ id: 'c2', filename: 'YouTube: dQw4w9WgXcQ', mime_type: 'video/youtube', duration_sec: 212 }], {});
  assert.equal(yt.name, 'YouTube: dQw4w9WgXcQ');
  assert.equal(yt.duration, 212);
});

test('get_display returns an answer, not a database row', () => {
  // The raw row is ~80 columns and its assignments carry filepaths and thumbnail paths. A model
  // reading that spends its context on storage detail instead of the question it was asked.
  const shaped = tools.byName('get_display').shape({
    id: 'd1', name: 'Lobby', status: 'online', screen_width: 1920, screen_height: 1080,
    app_version: '2.1.6', last_heartbeat: 1790000000, device_token: 'SECRET', settings_pin: '1234',
    assignments: [
      { id: 'a1', filename: 'promo.mp4', duration_sec: 15, filepath: '/uploads/x', thumbnail_path: '/t/x' },
      { id: 'a2', widget_id: 'w1', widget_name: 'Weather', content_duration: 10, orphan: 1 },
    ],
  });
  assert.equal(shaped.resolution, '1920x1080');
  assert.match(shaped.last_heartbeat, /^\d{4}-\d{2}-\d{2}T/, 'a timestamp a model can reason about');
  assert.equal(shaped.now_playing.length, 2);
  assert.equal(shaped.now_playing[0].name, 'promo.mp4');
  assert.equal(shaped.now_playing[1].kind, 'widget');
  assert.equal(shaped.now_playing[1].orphan, true, 'an assignment whose content is gone should be visible');
  // ⚠️ Nothing sensitive, and no storage paths, survive the shaping.
  const json = JSON.stringify(shaped);
  for (const leak of ['SECRET', 'settings_pin', '1234', 'filepath', 'thumbnail_path', '/uploads/']) {
    assert.ok(!json.includes(leak), `get_display leaked ${leak}`);
  }
  // An online screen has no offline reason to report.
  assert.equal(shaped.offline_reason, null);
});

test('#732 list_displays surfaces tags, location and notes, and filters by tag', () => {
  const rows = [
    { id: 'd1', name: 'Lobby 55', status: 'online', tags: ['wall-55', 'site-a'], notes: 'top of the stairs',
      location_label: 'Lobby', latitude: 40.1, longitude: -74.2, last_heartbeat: 1790000000 },
    { id: 'd2', name: 'Cafe', status: 'online', tags: ['site-b'], notes: null,
      location_label: null, latitude: null, longitude: null },
  ];
  const all = tools.byName('list_displays').shape(rows, {});
  assert.deepEqual(all[0].tags, ['wall-55', 'site-a']);
  assert.deepEqual(all[0].location, { label: 'Lobby', latitude: 40.1, longitude: -74.2 });
  assert.equal(all[0].notes, 'top of the stairs');
  assert.equal(all[1].location, null, 'no location set reads as null, not an empty object');
  // the tag filter is case-insensitive and is what dynamic groups are built on
  const tagged = tools.byName('list_displays').shape(rows, { tag: 'WALL-55' });
  assert.equal(tagged.length, 1);
  assert.equal(tagged[0].id, 'd1');
  assert.equal(tools.byName('list_displays').shape(rows, { tag: 'nope' }).length, 0);
});

test('#732 get_display surfaces the Device Info settings (and still no secrets)', () => {
  const shaped = tools.byName('get_display').shape({
    id: 'd1', name: 'Lobby', status: 'online', orientation: 'portrait',
    tags: ['wall-55'], notes: 'n', location_label: 'Lobby', latitude: 1, longitude: 2,
    background_color: '#202020', default_content_id: 'c9', reboot_schedule: '03:30',
    ota_enabled: 1, ota_beta: 0, device_token: 'SECRET', assignments: [],
  });
  assert.deepEqual(shaped.tags, ['wall-55']);
  assert.deepEqual(shaped.location, { label: 'Lobby', latitude: 1, longitude: 2 });
  assert.equal(shaped.background_color, '#202020');
  assert.equal(shaped.reboot_schedule, '03:30');
  assert.equal(shaped.ota_enabled, true);
  assert.equal(shaped.ota_beta, false, 'the 0/1 columns become booleans');
  assert.ok(!JSON.stringify(shaped).includes('SECRET'), 'still no secrets');
});

test('get_display surfaces device health, the OS update policy that applies and preload', () => {
  const shaped = tools.byName('get_display').shape({
    id: 'd1', name: 'Lobby', status: 'online', assignments: [],
    health_warnings: [{ code: 'os_security_updates', level: 'warn', count: 2, total: 5 }],
    os_update_effective: { policy: 'security', time: '03:00', source: 'group' },
    os_health: { security_packages: ['libgd3'] }, preload_mode: 'images', device_token: 'SECRET',
  });
  assert.deepEqual(shaped.health_warnings, [{ code: 'os_security_updates', level: 'warn', count: 2, total: 5 }]);
  assert.deepEqual(shaped.os_updates, { policy: 'security', time: '03:00', source: 'group' });
  assert.equal(shaped.preload_mode, 'images');
  assert.equal(shaped.os_health, undefined, 'the raw OS report stays out of the answer');
  const bare = tools.byName('get_display').shape({ id: 'd2', name: 'x', status: 'offline', assignments: [] });
  assert.deepEqual(bare.health_warnings, []);
  assert.equal(bare.os_updates, null);
  assert.equal(bare.preload_mode, null);
});

test('#1094 zone playlists: two write tools, and get_display lists the zones to pick from', () => {
  const d = tools.toRequest(tools.byName('set_display_zone_playlist'), { display_id: 'd1', zone_id: 'z/1', playlist_id: 'p1', extra: 'x' });
  assert.equal(d.method, 'PUT');
  assert.equal(d.path, '/api/devices/d1/zone-overrides/z%2F1', 'the zone id is encoded');
  assert.deepEqual(d.body, { playlist_id: 'p1' });
  const g = tools.toRequest(tools.byName('set_group_zone_playlist'), { group_id: 'g1', zone_id: 'z1', playlist_id: 'p1' });
  assert.equal(g.path, '/api/groups/g1/zone-overrides/z1');
  for (const n of ['set_display_zone_playlist', 'set_group_zone_playlist']) {
    assert.equal(tools.byName(n).scope, 'write');
    assert.equal(tools.toolsForScope('read').some((t) => t.name === n), false);
  }
  const shaped = tools.byName('get_display').shape({ id: 'd1', name: 'x', status: 'online', assignments: [],
    active_layout_zones: [{ id: 'z1', name: 'Offers', width_percent: 30, is_main: 0 }] });
  assert.deepEqual(shaped.layout_zones, [{ id: 'z1', name: 'Offers' }]);
});

test('update_display_settings sets preload, and never the OS update policy', () => {
  const def = tools.byName('update_display_settings');
  const req = tools.toRequest(def, { display_id: 'd1', preload_mode: 'all', os_update_policy: 'all', os_update_time: '02:00' });
  assert.deepEqual(req.body, { preload_mode: 'all' }, 'root-level OS installs are not a write-scope assistant setting');
  assert.equal(def.input.properties.os_update_policy, undefined);
  assert.equal(tools.toRequest(def, { display_id: 'd1', preload_mode: null }).body.preload_mode, null, 'null sets it back to Standard');
});

test('#732 update_display_settings sends only declared fields and echoes the settings', () => {
  // mass-assignment guard: a model passing extra keys cannot set fields the tool never advertised.
  const req = tools.toRequest(tools.byName('update_display_settings'), {
    display_id: 'd1', tags: ['wall-55', 'site-a'], orientation: 'portrait', reboot_schedule: '03:30',
    ota_enabled: false, workspace_id: 'other-ws', is_admin: true,
  });
  assert.equal(req.method, 'PUT');
  assert.equal(req.path, '/api/devices/d1');
  assert.deepEqual(req.body, { tags: ['wall-55', 'site-a'], orientation: 'portrait', reboot_schedule: '03:30', ota_enabled: false });
  // it is a write tool, so a read token never sees it
  assert.equal(tools.toolsForScope('read').some((t) => t.name === 'update_display_settings'), false);
  assert.equal(tools.toolsForScope('write').some((t) => t.name === 'update_display_settings'), true);
  // the answer echoes what now applies, with no raw-row noise
  const shaped = tools.byName('update_display_settings').shape({
    id: 'd1', name: 'Lobby', status: 'online', tags: ['wall-55'], orientation: 'portrait',
    reboot_schedule: '03:30', ota_enabled: 1, ota_beta: 0, device_token: 'SECRET',
  });
  assert.deepEqual(shaped.tags, ['wall-55']);
  assert.equal(shaped.ota_enabled, true);
  assert.ok(!JSON.stringify(shaped).includes('SECRET'));
});

test('⚠️ the published server card cannot disagree with the handshake', () => {
  /*
   * SEP-1649. A card is a promise a client acts on BEFORE it connects — it picks an endpoint, a
   * transport and an auth strategy from it. If it disagrees with `initialize`, the client finds out
   * only after connecting, which is the expensive moment. So both come from `identity()`, and this
   * asserts the route uses it rather than restating the same fields by hand.
   */
  const routeSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const start = routeSrc.indexOf("app.get('/.well-known/mcp/server-card.json'");
  assert.ok(start > 0, 'the server card route is missing');
  // ⚠️ To the NEXT route, not to the first `});` — the identity call ends in `});` itself, so that
  // cut the window off before the half of the handler worth asserting on.
  const body = routeSrc.slice(start, routeSrc.indexOf('app.get(', start + 10));
  assert.match(body, /mcpProtocol\.identity\(/, 'the card must be built from the shared identity');
  assert.ok(!/name: 'screentinker'/.test(body), 'the card must not restate serverInfo by hand');
  assert.ok(!/listChanged/.test(body), 'the card must not restate capabilities by hand');

  // What the spec requires of the document itself.
  const id = protocol.identity({ version: '9.9.9' });
  assert.equal(id.serverInfo.name, 'screentinker');
  assert.equal(id.serverInfo.version, '9.9.9');
  assert.ok(id.capabilities.tools, 'the card must list the tools capability');
  assert.match(body, /endpoint: `\$\{base\}\/mcp`/, 'it must name the transport endpoint');

  // ⚠️ And it must not read as a grant. The endpoint still refuses everything without a token, so
  // the card points at the document that says a human has to issue one.
  assert.match(body, /auth\.md/);
  assert.match(body, /no programmatic registration/i);
});

// ───────────────────────────── the protocol ─────────────────────────────

const ctx = () => ({
  version: '2.1.6',
  instructions: 'test',
  manifest: () => tools.manifest('read'),
  callTool: async (name) => (name === 'boom'
    ? { isError: true, text: 'it failed' }
    : { isError: false, text: '{}' }),
});

test('initialize echoes a protocol version we know, and falls back to ours', async () => {
  for (const v of protocol.PROTOCOL_VERSIONS) {
    const r = await protocol.handleMessage(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: v } }, ctx());
    assert.equal(r.result.protocolVersion, v, 'a client on a version we speak keeps it');
  }
  const r = await protocol.handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, ctx());
  assert.equal(r.result.protocolVersion, protocol.LATEST);
});

test('we advertise only capabilities we have', async () => {
  const r = await protocol.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, ctx());
  assert.deepEqual(Object.keys(r.result.capabilities), ['tools']);
  // An empty capability is a client feature that renders a blank panel.
  assert.equal(r.result.capabilities.tools.listChanged, false,
    'promising change notifications we never send leaves a client subscribed forever');
  assert.ok(!('resources' in r.result.capabilities));
  assert.ok(!('prompts' in r.result.capabilities));
});

test('⚠️ a notification is never answered', async () => {
  // JSON-RPC: a message with no id gets no response. Replying leaves a client waiting for something
  // it did not ask for while a stray response arrives out of band.
  for (const m of [
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } },
    { jsonrpc: '2.0', method: 'ping' },
    { jsonrpc: '2.0', method: 'made/up' },
  ]) {
    assert.equal(await protocol.handleMessage(m, ctx()), null, `answered a notification: ${m.method}`);
  }
});

test('⚠️ a failed tool is a RESULT, not a JSON-RPC error', async () => {
  /*
   * A protocol error means "this call was malformed". A 404 from the API means "that display does not
   * exist" — information the model should see and act on. Returned as a protocol error it is hidden
   * from the model entirely and the agent simply stops.
   */
  const r = await protocol.handleMessage(
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'boom' } }, ctx());
  assert.ok(!r.error, 'a tool failure must not be a protocol error');
  assert.equal(r.result.isError, true);
  assert.equal(r.result.content[0].text, 'it failed');
});

test('malformed requests are refused cleanly', async () => {
  for (const bad of [null, 'nope', 42, {}, { jsonrpc: '1.0', id: 1, method: 'x' }, { jsonrpc: '2.0', id: 1 }]) {
    const r = await protocol.handleMessage(bad, ctx());
    assert.equal(r.error.code, protocol.ERR.INVALID_REQUEST, `not refused: ${JSON.stringify(bad)}`);
  }
  const noName = await protocol.handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} }, ctx());
  assert.equal(noName.error.code, protocol.ERR.INVALID_PARAMS);
});

// ───────────────────────────── the boundary ─────────────────────────────

test('⚠️ tools reach the data ONLY through our own HTTP API', () => {
  /*
   * The whole security design. If a tool ever reads the database directly it has forked the
   * permission model — tenancy, scope and the replica proxy all live in the HTTP path.
   */
  assert.ok(!/require\('\.\.\/\.\.\/db\//.test(TOOLS_SRC), 'the catalogue must not reach the database');
  assert.ok(!/\bdb\.prepare\(/.test(TOOLS_SRC), 'the catalogue must not run SQL');
  assert.match(ROUTE_SRC, /await fetch\(url, \{/, 'tool calls go out over HTTP');
  assert.match(ROUTE_SRC, /Authorization: authorization/, "carrying the CALLER'S token, not a server one");

  // The one database read in the route is the scope lookup, which grants nothing.
  const sql = ROUTE_SRC.match(/db\.prepare\([^)]*\)/g) || [];
  assert.equal(sql.length, 1, `expected only the scope lookup, found ${sql.length} queries`);
  assert.match(sql[0], /SELECT scope, revoked_at FROM api_tokens/);
});

test('the loopback origin is never the public URL', () => {
  // A tool call must reach THIS process. Sending it to APP_URL would route through whatever proxy or
  // CDN sits in front of the hostname — and on a replica, to the wrong node entirely.
  const fn = ROUTE_SRC.slice(ROUTE_SRC.indexOf('function selfOrigin'), ROUTE_SRC.indexOf('/* Run one tool'));
  // ⚠️ Comments stripped: the function's own comment says "never APP_URL", so an absence assertion
  // against the raw source fails on the note explaining the rule. Third time this pattern has bitten
  // in this codebase — assert on code, never on prose about code.
  const code = fn.replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.match(code, /127\.0\.0\.1/);
  assert.ok(!/APP_URL/.test(code), 'the loopback origin must not be built from the public URL');
});

test('a revoked token is refused', () => {
  const fn = ROUTE_SRC.slice(ROUTE_SRC.indexOf('function scopeOf'), ROUTE_SRC.indexOf('function selfOrigin'));
  assert.match(fn, /revoked_at/);
  assert.match(fn, /startsWith\(TOKEN_PREFIX\)/);
});

test('the scope check is applied to a CALL, not just to the listing', () => {
  // A client may hold a stale tool list, and a model may guess a plausible name — so a tool missing
  // from the manifest is not a tool that cannot be called.
  const fn = ROUTE_SRC.slice(ROUTE_SRC.indexOf('async function callTool'));
  assert.match(fn, /SCOPE_RANK\[tool\.scope\]/);
  assert.match(fn, /needs a token with/);
  assert.match(fn, /retrying will not help/, 'tell the agent not to loop on it');
});

test('the endpoint refuses to stream rather than holding a socket open forever', () => {
  // GET is the server-initiated stream in Streamable HTTP. We never initiate anything; an idle open
  // stream would look like a working feature.
  assert.match(ROUTE_SRC, /router\.get\('\/'/);
  assert.match(ROUTE_SRC, /status\(405\)/);
});

test('tool calls cannot hang the request forever', () => {
  assert.match(ROUTE_SRC, /AbortController/);
  assert.match(ROUTE_SRC, /CALL_TIMEOUT_MS = \d+/);
});

test('the MCP endpoint is advertised where an agent will look', () => {
  const ai = require('../lib/ai-surface');
  const cat = ai.apiCatalog('https://screentinker.com');
  assert.match(JSON.stringify(cat), /https:\/\/screentinker\.com\/mcp/);
  assert.match(ai.authMarkdown('https://screentinker.com'), /Model Context Protocol/);
});

test('get_playlist: a head office playlist says it is locked, and a local slot is a slot (spec §6.5)', () => {
  // An agent told "add to this playlist" must be able to see, before it tries, that head office's
  // playlist is read-only and which rows are local slots — and an ordinary playlist must look exactly
  // as it did (no corporate keys at all).
  const corp = tools.byName('get_playlist').shape({
    id: 'P', name: 'Brand loop', status: 'published', corporate: 1,
    items: [
      { id: 1, filename: 'brand.png', duration_sec: 10 },
      { id: 2, slot_id: 'S1', slot: { name: 'Store promo' }, duration_sec: 10 },
    ],
  }, {});
  assert.equal(corp.corporate, true);
  assert.deepEqual(corp.items.map((i) => i.kind), ['content', 'slot']);
  assert.equal(corp.items[1].name, 'Store promo');
  assert.equal(corp.items[1].slot_id, 'S1');
  assert.ok(corp.items.every((i) => i.locked === true));
  const fill = tools.byName('get_playlist').shape({ id: 'F', name: 'Store promo — Store 1', status: 'draft', corporate: 0,
    corporate_slot: { slot_name: 'Store promo', playlist_name: 'Brand loop', fill_id: 'x' }, items: [{ id: 3, filename: 'a.png' }] }, {});
  assert.deepEqual(fill.corporate_slot, { slot_name: 'Store promo', corporate_playlist: 'Brand loop' });
  assert.ok(!('locked' in fill.items[0]));
  const plain = tools.byName('get_playlist').shape({ id: 'Q', name: 'Lobby', status: 'draft', items: [{ id: 4, filename: 'b.png' }] }, {});
  assert.ok(!('corporate' in plain) && !('corporate_slot' in plain) && !('locked' in plain.items[0]) && !('slot_id' in plain.items[0]));
  for (const name of ['add_to_playlist', 'publish_playlist']) {
    assert.match(tools.byName(name).description, /Corporate playlists are read-only; to add local content, add to the slot playlist named in the error\./);
  }
});

// ───────────────────────────── QA fixes (end-to-end run on 86f00d24) ─────────────────────────────
// The behaviour is exercised against a real server in test/mcp-integration.test.js; these pin the
// mappings at the unit level, where a regression names the line that broke.

test('⚠️ the command tools offer exactly what a write token may send', () => {
  const { WRITE_SCOPE_COMMANDS, commandScope } = require('../lib/device-command');
  for (const name of ['send_command', 'send_group_command']) {
    const t = tools.byName(name);
    assert.equal(t.scope, 'write');
    assert.deepEqual([...t.input.properties.command.enum].sort(), [...WRITE_SCOPE_COMMANDS].sort(),
      `${name} must list exactly the commands the route lets a write token send`);
  }
  assert.equal(commandScope('refresh'), 'write');
  for (const t of ['reboot', 'shell', 'install_apk', 'set_server_url', 'set_system_brightness', undefined, 'made_up']) {
    assert.equal(commandScope(t), 'full', `${t} must need full`);
  }
  // One helper on both routes.
  for (const f of ['devices.js', 'device-groups.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', f), 'utf8');
    assert.match(src, /router\.post\('\/:id\/command', requireCommandScope,/, `${f} must gate commands with requireCommandScope`);
  }
});

test('⚠️ set_volume / set_brightness send payload.level as a 0..1 fraction', () => {
  for (const name of ['send_command', 'send_group_command']) {
    const idKey = name === 'send_command' ? 'display_id' : 'group_id';
    const vol = tools.toRequest(tools.byName(name), { [idKey]: 'x', command: 'set_volume', value: 40 });
    assert.deepEqual(vol.body, { type: 'set_volume', payload: { level: 0.4 } });
    const bri = tools.toRequest(tools.byName(name), { [idKey]: 'x', command: 'set_brightness', value: 100 });
    assert.deepEqual(bri.body, { type: 'set_brightness', payload: { level: 1 } });
    assert.deepEqual(tools.toRequest(tools.byName(name), { [idKey]: 'x', command: 'refresh' }).body, { type: 'refresh' });
    assert.match(tools.validate(tools.byName(name), { [idKey]: 'x', command: 'set_volume' }), /needs a value/);
    assert.match(tools.validate(tools.byName(name), { [idKey]: 'x', command: 'set_volume', value: 101 }), /at most 100/);
  }
});

test('add_to_playlist sends duration_sec, and takes a widget instead of content', () => {
  const t = tools.byName('add_to_playlist');
  assert.deepEqual(tools.toRequest(t, { playlist_id: 'p', content_id: 'c', duration: 20 }).body, { content_id: 'c', duration_sec: 20 });
  assert.deepEqual(tools.toRequest(t, { playlist_id: 'p', widget_id: 'w' }).body, { widget_id: 'w' });
  assert.match(tools.validate(t, { playlist_id: 'p' }), /exactly one/);
  assert.match(tools.validate(t, { playlist_id: 'p', content_id: 'c', widget_id: 'w' }), /exactly one/);
});

test('list_schedules sends display_id as the device_id filter', () => {
  assert.deepEqual(tools.toRequest(tools.byName('list_schedules'), { display_id: 'd1' }).query, { device_id: 'd1' });
  assert.deepEqual(tools.toRequest(tools.byName('list_schedules'), {}).query, {});
});

test('display group fields come from membership, never team_id', () => {
  const [d] = tools.byName('list_displays').shape([{ id: 'd', team_id: 'TEAM', group_ids: ['g1', 'g2'] }], {});
  assert.deepEqual(d.group_ids, ['g1', 'g2']);
  assert.equal(d.group_id, 'g1');
  const one = tools.byName('get_display').shape({ id: 'd', team_id: 'TEAM' });
  assert.deepEqual(one.group_ids, []);
  assert.equal(one.group_id, null);
  assert.ok(!/team_id/.test(TOOLS_SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'no tool reads team_id');
});

test('⚠️ add_web_page makes a webpage widget; add_media_url always sends a mime type', () => {
  const page = tools.toRequest(tools.byName('add_web_page'), { url: 'https://intranet.example.com/menu' });
  assert.equal(page.path, '/api/widgets');
  assert.deepEqual(page.body, { widget_type: 'webpage', name: 'intranet.example.com/menu',
    config: { url: 'https://intranet.example.com/menu', zoom: 100, refresh_interval: 0 } });
  assert.match(tools.validate(tools.byName('add_web_page'), { url: 'javascript:alert(1)' }), /must match/);

  const m = tools.byName('add_media_url');
  const mime = (url, type) => tools.toRequest(m, { url, type }).body.mime_type;
  assert.equal(mime('https://x.test/a.MP4'), 'video/mp4');
  assert.equal(mime('https://x.test/a.webm?sig=1'), 'video/webm');
  assert.equal(mime('https://x.test/a.png'), 'image/png');
  assert.equal(mime('https://x.test/a.mp3'), 'audio/mpeg');
  assert.equal(mime('https://x.test/feed', 'video'), 'video/mp4');
  assert.equal(mime('https://x.test/a.png', 'video'), 'video/mp4', 'an explicit family wins over a contradicting extension');
  assert.match(tools.validate(m, { url: 'https://x.test/page' }), /pass `type`/);
});

test('⚠️ every argument is validated against the published schema', () => {
  const v = (name, args) => tools.validate(tools.byName(name), args);
  assert.match(v('send_command', { display_id: 'd', command: 'shell' }), /must be one of/);
  assert.match(v('list_displays', { search: 7 }), /must be a string/);
  assert.match(v('list_content', { search: { $ne: 1 } }), /must be a string/);
  assert.match(v('create_playlist', { name: ['x'] }), /must be a string/);
  assert.match(v('create_playlist', { name: 'x'.repeat(100000) }), /longer than 200/);
  assert.match(v('create_playlist', { name: 'ok', description: 'x'.repeat(1001) }), /longer than 1000/);
  assert.match(v('get_playlist', { playlist_id: 'x'.repeat(65) }), /longer than 64/);
  assert.match(v('uptime_report', { days: 1.5 }), /must be an integer/);
  assert.match(v('uptime_report', { days: 0 }), /at least 1/);
  assert.match(v('get_display', []), /JSON object/);
  assert.equal(v('create_playlist', { name: 'Lobby' }), null);
  assert.equal(v('create_playlist', { name: 'Lobby', description: null }), null, 'an optional null is absent');
  assert.equal(v('list_displays', { status: 'online', search: 'lob' }), null);
  // The caps are in the PUBLISHED schema, so a client can see them before it calls.
  for (const t of tools.manifest('full')) {
    for (const [k, p] of Object.entries(t.inputSchema.properties || {})) {
      if (p.type === 'string') assert.ok(Number.isInteger(p.maxLength), `${t.name}.${k} has no maxLength`);
    }
  }
});

test('an invalid-params tool call is a JSON-RPC -32602, not a result', async () => {
  const c = { ...ctx(), callTool: async () => ({ invalidParams: true, text: 'Invalid arguments for x: name must be a string' }) };
  const r = await protocol.handleMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'x', arguments: { name: 1 } } }, c);
  assert.equal(r.error.code, protocol.ERR.INVALID_PARAMS);
  assert.match(r.error.message, /name must be a string/);
});

test('list_playlists and rename_display are shaped', () => {
  const [p] = tools.byName('list_playlists').shape([{ id: 'p', name: 'n', status: 'draft', item_count: 2, display_count: 1,
    published_snapshot: '{"STALE":1}', published_structure: '{}', user_id: 'u', workspace_id: 'w' }]);
  assert.deepEqual(p, { id: 'p', name: 'n', description: null, status: 'draft', item_count: 2, display_count: 1 });
  const r = tools.byName('rename_display').shape({ id: 'd', name: 'Lobby', status: 'online', device_token: 't', user_id: 'u' });
  assert.deepEqual(r, { id: 'd', name: 'Lobby', status: 'online' });
});

test('the forwarded client address is believed only when signed, fresh, for this path, from loopback', () => {
  const f = require('../lib/forwarded-client-ip');
  const { getClientIp } = require('../services/activity');
  const now = Date.now();
  const req = (peer, value, url = '/api/content', ip = peer) => ({
    headers: value === undefined ? {} : { [f.HEADER]: value }, socket: { remoteAddress: peer }, originalUrl: url, ip,
  });
  const good = f.sign('198.51.100.5', '/api/content', now);
  assert.equal(f.verify(req('127.0.0.1', good), now), '198.51.100.5');
  assert.equal(f.verify(req('::ffff:127.0.0.1', good, '/api/content?x=1'), now), '198.51.100.5', 'query is not part of the path');
  assert.equal(getClientIp(req('127.0.0.1', good)), '198.51.100.5');
  // From outside: ignored even when correctly signed.
  assert.equal(f.verify(req('203.0.113.9', good), now), null);
  assert.equal(getClientIp(req('203.0.113.9', good)), '203.0.113.9');
  // Wrong path, stale, tampered address, bad MAC, garbage.
  assert.equal(f.verify(req('127.0.0.1', good, '/api/playlists'), now), null);
  assert.equal(f.verify(req('127.0.0.1', good), now + f.MAX_AGE_MS + 1), null);
  assert.equal(f.verify(req('127.0.0.1', good.replace('198.51.100.5', '198.51.100.6')), now), null);
  assert.equal(f.verify(req('127.0.0.1', `198.51.100.5;${now};${'0'.repeat(64)}`), now), null);
  for (const junk of ['', 'x', 'a;b;c', `not-an-ip;${now};${'0'.repeat(64)}`, 'x'.repeat(500)]) {
    assert.equal(f.verify(req('127.0.0.1', junk), now), null, `accepted ${junk.slice(0, 20)}`);
  }
  // No header: getClientIp unchanged.
  assert.equal(getClientIp(req('127.0.0.1', undefined, '/', '192.0.2.1')), '192.0.2.1');
  // And the MCP route actually sends it.
  assert.match(ROUTE_SRC, /forwardedClientIp\.sign\(clientIp, url\.pathname\)/);
});

test('/mcp parses its own body: the global parser skips it', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /isMcpPath\(req\.path\) \? next\(\) : jsonBody\(req, res, next\)/);
  assert.match(ROUTE_SRC, /entity\.parse\.failed/);
  assert.match(ROUTE_SRC, /express\.json\(\{ limit: '1mb' \}\)/);
});
