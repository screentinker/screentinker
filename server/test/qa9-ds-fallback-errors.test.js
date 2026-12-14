'use strict';

/*
 * QA pass 9 friction, data sources:
 *   - `{{ds:slug.key|text}}` shows `text` while the field is empty (a timetable feed that returned an
 *     empty list showed "B12:  at  B14: "), on the first render and when the field is patched live;
 *   - a sync error that quotes the data (a CSV that came back as binary) has its control characters
 *     replaced and its length capped, on the Data sources page and in the log.
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'st-qa9-ds-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const S = require('../lib/slide-render');
const service = require('../lib/data-sources/service');
const tabular = require('../lib/data-sources/tabular');

const slide = (headline) => ({
  template: { background: '#101820', elements: [{ slot: 'headline', kind: 'head', box: { x: 8, y: 30, w: 80 }, style: { color: '#FFFFFF', font: 'sans', size_cqw: 5 } }] },
  fields: { headline },
});
const resolve = (vals) => (slug, key) => vals[`${slug}.${key}`];

test('a fallback shows while the field is empty or missing, and the value when there is one', () => {
  const tag = 'B12: {{ds:tt.b12_course|No lecture}} at {{ds:tt.b12_time|--}}';
  assert.equal(S.interpolateDataSources(tag, resolve({})), 'B12: No lecture at --');
  assert.equal(S.interpolateDataSources(tag, resolve({ 'tt.b12_course': '', 'tt.b12_time': null })), 'B12: No lecture at --');
  assert.equal(S.interpolateDataSources(tag, resolve({ 'tt.b12_course': 'Organic chemistry', 'tt.b12_time': '10:00' })), 'B12: Organic chemistry at 10:00');
  assert.equal(S.interpolateDataSources('{{ds:tt.b12_course}}', resolve({})), '', 'no fallback: empty, as before');
  assert.equal(S.interpolateDataSources('{{ds:tt.x|a{b}}', resolve({})), '{{ds:tt.x|a{b}}', 'braces are not a fallback: the text is left alone');
  const html = S.renderSlideHtml(slide(tag), { resolveData: resolve({}) });
  assert.match(html, /B12: No lecture at --/);
});

test('live patch: an emptied field shows its fallback, escaped', () => {
  const html = S.renderSlideHtml(slide('{{ds:tt.b12_course|<b>None</b>}}'), { fieldMarkers: true, resolveData: resolve({ 'tt.b12_course': 'Physics' }) });
  assert.match(html, /<span data-ds="tt\.b12_course" data-ds-fallback="&lt;b&gt;None&lt;\/b&gt;">Physics<\/span>/);
  const empty = S.renderSlideHtml(slide('{{ds:tt.b12_course|No lecture}}'), { fieldMarkers: true, resolveData: resolve({}) });
  assert.match(empty, /data-ds-fallback="No lecture">No lecture<\/span>/);
  // Run the injected agent against a fake document: a patch to '' shows the fallback, a value replaces it.
  const script = (html.match(/<script>\s*\(function\(\)\{\s*function sel[\s\S]*?<\/script>/) || [])[0];
  assert.ok(script, 'the patch agent is in the page');
  const node = { textContent: 'Physics', getAttribute: (a) => (a === 'data-ds-fallback' ? '<b>None</b>' : null) };
  let handler = null;
  const win = { addEventListener: (ev, fn) => { if (ev === 'message') handler = fn; }, CSS: null, parent: { postMessage() {} } };
  vm.runInNewContext(script.replace(/^<script>|<\/script>$/g, ''), { window: win, document: { querySelectorAll: () => [node] } });
  handler({ data: { type: 'st-ds-patch', id: 1, fields: { 'tt.b12_course': '' } }, source: win.parent });
  assert.equal(node.textContent, '<b>None</b>', 'set as text, never markup');
  handler({ data: { type: 'st-ds-patch', id: 2, fields: { 'tt.b12_course': 'Biology' } }, source: win.parent });
  assert.equal(node.textContent, 'Biology');
});

test('a widget whose tag has a fallback still counts as showing that key', () => {
  assert.equal(service.showsChange('{"fields":{"h":"{{ds:tt.b12_course|No lecture}}"}}', 'tt', ['b12_course']), true);
  assert.equal(service.showsChange('{"fields":{"h":"{{ds:tt.b12_course|No lecture}}"}}', 'tt', ['b14_course']), false);
});

test('sync errors: control characters are replaced and the text is capped', () => {
  const bin = '\u0000\u0001PK\u0003\u0004garbage\u0007\u001b[31m\u0085x�';
  const cleaned = service.cleanErrorText(`bad ${bin} end`);
  assert.doesNotMatch(cleaned, /[\u0000-\u001f\u007f-\u009f�]/);
  assert.match(cleaned, /^bad PK garbage \[31m x end$/);
  assert.equal(service.cleanErrorText('x'.repeat(1000), 300).length, 300);
  assert.match(service.cleanErrorText('x'.repeat(1000), 300), /\.\.\.$/);
  assert.equal(service.cleanErrorText('a\ud800b'), 'a b', 'a lone surrogate');
  const { UserFacingError } = require('../lib/data-sources/http');
  assert.equal(service.describeSyncError(new UserFacingError(`The data has ${bin}`)).includes('\u0000'), false);
  // The key column message names the columns of a binary "CSV" without its control characters.
  const table = { columns: [{ key: 'c0', name: '\u0000\u0001PK\u0003\u0004garbage' + 'y'.repeat(100) }, { key: 'c1', name: 'Column 2' }], rows: [] };
  let msg = '';
  try { tabular.flattenTable(table, { keyColumn: 'Room' }); } catch (e) { msg = e.userMessage || e.message; }
  assert.match(msg, /The key column "Room" is not in the data \(its columns: PK garbagey+, Column 2\)/);
  assert.doesNotMatch(msg, /[\u0000-\u001f]/);
  assert.ok(!/y{41}/.test(msg), 'each column name is capped');
});
