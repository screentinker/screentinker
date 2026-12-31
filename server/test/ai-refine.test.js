'use strict';
/* The AI changes a slide that is there (#1342): only what it names, only on this slide, and only within bounds. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../lib/ai-refine');
const slide = () => ({
  template: { background: '#101820', elements: [
    { slot: 'pic', kind: 'image', content_id: 'secret-file-id', box: { x: 0, y: 0, w: 100, h: 100 }, style: {} },
    { slot: 'title', kind: 'head', box: { x: 5, y: 10, w: 80 }, style: { color: '#FFF', size_cqw: 5, weight: 700, align: 'left', font: 'serif' } },
    { slot: 'price', kind: 'stat', box: { x: 60, y: 60, w: 30 }, style: { size_cqw: 8 } },
    { slot: 'code', kind: 'qr', box: { x: 80, y: 70, w: 15, h: 25 }, style: {} } ] },
  fields: { title: 'Høstsalg', price: '{{ds:shop.price}} kr', code: 'https://example.com/private' },
});
const run = (a, s = slide()) => R.normalize(a, s);

test('the model sees words, places and looks, and no file, address or font', () => {
  const v = R.view(slide()), all = JSON.stringify(v);
  assert.equal(v.elements.length, 4);
  assert.deepEqual(v.elements[1], { id: 'title', kind: 'head', x: 5, y: 10, w: 80, text: 'Høstsalg', size: 5, weight: 700, align: 'left', color: '#ffffff' });
  assert.ok(!/secret-file-id|example\.com|serif/.test(all));
});
test('one property changed is one change; the same value again is none', () => {
  const c = run({ edits: [{ id: 'title', size: 6.5, x: 5, color: '#ffffff', text: 'Høstsalg' }], reply: 'Større  overskrift' });
  assert.deepEqual(c.edits, [{ id: 'title', size: 6.5 }]); assert.equal(c.count, 1); assert.equal(c.reply, 'Større overskrift');
  assert.equal(run({ edits: [{ id: 'title', size: 5 }], background: '#101820' }).count, 0);
});
test('unknown elements, odd properties and wrong values are dropped', () => {
  const c = run({ edits: [{ id: 'nope', size: 3 }, { id: '__proto__', x: 1 }, { id: 'title', color: 'red;--x:url(javascript:1)', size: 'huge', align: 'middle', content_id: 'x', onclick: 'x', weight: null, opacity: true }], remove: ['nope', 5, null], background: 'url(x)' });
  assert.equal(c.count, 0); assert.equal(c.background, undefined);
  for (const bad of [null, 'text', [], { edits: 'x', remove: {}, add: 3 }, { edits: [null, 1, []] }]) assert.equal(run(bad).count, 0);
});
test('numbers stay on the canvas, and what hung over the edge on purpose may stay there', () => {
  const [e] = run({ edits: [{ id: 'title', x: 60 }] }).edits; assert.equal(e.x, 20);
  assert.equal(run({ edits: [{ id: 'title', w: 500, size: 900 }] }).edits[0].w, 95);
  assert.equal(run({ edits: [{ id: 'title', size: 900 }] }).edits[0].size, 40);
  const s = slide(); s.template.elements[1].box = { x: 50, y: 10, w: 80 };
  assert.deepEqual(run({ edits: [{ id: 'title', x: 45 }] }, s).edits, [{ id: 'title', x: 45 }]);
});
test('a data field is never lost, and a QR address is not text to rewrite', () => {
  const c = run({ edits: [{ id: 'price', text: '49 kr', size: 9 }, { id: 'code', text: 'https://evil.example' }] });
  assert.deepEqual(c.edits, [{ id: 'price', size: 9 }]); assert.equal(c.notes.length, 1);
  assert.equal(run({ edits: [{ id: 'price', text: 'Nå {{ds:shop.price}} kr' }] }).edits[0].text, 'Nå {{ds:shop.price}} kr');
});
test('a text longer than the model is shown is not cut short', () => {
  const s = slide(); s.fields.title = 'a'.repeat(3000);
  const c = run({ edits: [{ id: 'title', text: 'b'.repeat(1000) }] }, s); assert.equal(c.count, 0); assert.equal(c.notes.length, 1);
});
test('an emptied text is refused; removing is said as removing', () => {
  assert.equal(run({ edits: [{ id: 'title', text: '  ' }] }).count, 0);
  const c = run({ edits: [{ id: 'title', size: 9 }], remove: ['title', 'title', 'pic'] }); assert.deepEqual(c.remove, ['title', 'pic']); assert.deepEqual(c.edits, []);
});
test('new elements: only plain kinds, only with words, at most six', () => {
  const c = run({ add: [{ kind: 'image', text: '', content_id: 'x' }, { kind: 'video', text: 'Hi' }, { kind: 'head' }, { kind: 'box', x: 90, w: 50, y: 80, h: 40, color: '#f00' }] });
  assert.deepEqual(c.add.map((a) => a.kind), ['body', 'box']);
  assert.deepEqual(c.add[1], { kind: 'box', x: 50, y: 60, w: 50, h: 40, color: '#ff0000' });
  assert.equal(run({ add: Array(40).fill({ kind: 'body', text: 'x' }) }).add.length, 6);
});
test('the request names what is selected and what was asked before, bounded', () => {
  const p = R.userPrompt(slide(), 'mer', Array(9).fill({ request: 'større', reply: 'ok' }), ['title', 'nope']);
  assert.ok(p.includes('["title"]') && !p.includes('nope')); assert.equal(p.split('større').length - 1, 4); assert.ok(p.endsWith('Request: mer'));
  assert.ok(!R.userPrompt(slide(), 'x', 'junk', 'junk').includes('Earlier'));
});
