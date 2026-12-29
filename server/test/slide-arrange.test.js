'use strict';

// The Slides editor's canvas arithmetic (frontend/js/components/slide-arrange.js): resize by handle,
// align, distribute, layer order, paste identity, slot repair and undo history. Pure, so pinned here;
// the browser half is test/slides-drag-e2e.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'frontend', 'js', 'components', 'slide-arrange.js')).href);
const R = (x, y, w, h) => ({ x, y, w, h });
const close = (a, b) => { for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} vs ${b[k]}`); };

test('resize: a corner moves only the edges it touches; the opposite corner stays put', async () => {
  const { resizeRect } = await load();
  close(resizeRect(R(10, 10, 20, 10), 'se', 5, 3), R(10, 10, 25, 13));
  close(resizeRect(R(10, 10, 20, 10), 'nw', 5, 3), R(15, 13, 15, 7));
  close(resizeRect(R(10, 10, 20, 10), 'e', 5, 99), R(10, 10, 25, 10));
  close(resizeRect(R(10, 10, 20, 10), 'n', 99, -4), R(10, 6, 20, 14));
});

test('resize: aspect lock keeps w:h at a corner and on a side', async () => {
  const { resizeRect } = await load();
  const r = resizeRect(R(10, 10, 20, 10), 'se', 10, 1, { keepAspect: true });
  assert.ok(Math.abs(r.w / r.h - 2) < 1e-9); close(r, R(10, 10, 30, 15));
  const s = resizeRect(R(10, 10, 20, 10), 'e', 10, 0, { keepAspect: true });
  close(s, R(10, 7.5, 30, 15));   // grows about its vertical centre
});

test('resize: from the centre grows both sides, and never below the minimum', async () => {
  const { resizeRect } = await load();
  close(resizeRect(R(10, 10, 20, 10), 'e', 5, 0, { fromCenter: true }), R(5, 10, 30, 10));
  const tiny = resizeRect(R(10, 10, 20, 10), 'w', 50, 0, { minW: 2 });
  assert.equal(tiny.w, 2); assert.equal(tiny.x, 28);
  const lockedTiny = resizeRect(R(0, 0, 20, 10), 'se', -100, -100, { keepAspect: true, minW: 2, minH: 0.5 });
  assert.ok(lockedTiny.w >= 2 && lockedTiny.h >= 0.5 && Math.abs(lockedTiny.w / lockedTiny.h - 2) < 1e-9);
});

test('fitBoxToAspect matches media proportions on any stage, keeps area and stays on-stage', async () => {
  const { fitBoxToAspect, boxMatchesAspect } = await load();
  const round2 = (v) => Math.round(v * 100) / 100;

  // 1:1 square logo into a 40x40 box on a 16:9 stage: visual ratio becomes 1:1, area stays 1600, centre stays (30, 50).
  const sq = fitBoxToAspect(R(10, 30, 40, 40), 1000, 1000, 16, 9);
  assert.ok(Math.abs((sq.w * 16) / (sq.h * 9) - 1) < 1e-9);
  assert.ok(Math.abs(sq.w * sq.h - 1600) < 1e-9);
  assert.ok(Math.abs((sq.x + sq.w / 2) - 30) < 1e-9 && Math.abs((sq.y + sq.h / 2) - 50) < 1e-9);
  assert.equal(boxMatchesAspect({ x: round2(sq.x), y: round2(sq.y), w: round2(sq.w), h: round2(sq.h) }, 1000, 1000, 16, 9), true);
  assert.equal(boxMatchesAspect(R(10, 40, 50, 30), 1000, 1000, 16, 9), false);

  // 9:16 portrait photo into a 50x30 box on a 16:9 stage.
  const port = fitBoxToAspect(R(10, 40, 50, 30), 1080, 1920, 16, 9);
  assert.ok(Math.abs((port.w * 16) / (port.h * 9) - 9 / 16) < 1e-9);
  assert.ok(port.x >= 0 && port.y >= 0 && port.x + port.w <= 100 + 1e-9 && port.y + port.h <= 100 + 1e-9);

  // Near-edge box stays clamped inside [0, 100].
  const corner = fitBoxToAspect(R(80, 80, 20, 20), 500, 1000, 16, 9);
  assert.ok(Math.abs((corner.w * 16) / (corner.h * 9) - 0.5) < 1e-9);
  assert.ok(corner.y >= 0 && corner.y + corner.h <= 100 + 1e-9);

  // Oversized area shrinks proportionally to fit inside 100x100 without distorting the ratio.
  const huge = fitBoxToAspect(R(5, 5, 90, 90), 900, 1600, 16, 9);
  assert.ok(huge.w <= 100 + 1e-9 && huge.h <= 100 + 1e-9);
  assert.ok(Math.abs((huge.w * 16) / (huge.h * 9) - 9 / 16) < 1e-9);

  // Missing or zero dimensions leave the box untouched.
  assert.deepEqual(fitBoxToAspect(R(10, 20, 30, 40), 0, 100, 16, 9), R(10, 20, 30, 40));
  assert.deepEqual(fitBoxToAspect(R(10, 20, 30, 40), null, null, 16, 9), R(10, 20, 30, 40));
});

test('align: several align to each other; one aligns to the slide', async () => {
  const { alignRects } = await load();
  const two = [R(10, 10, 10, 10), R(40, 30, 20, 10)];
  assert.deepEqual(alignRects(two, 'left').map((r) => r.x), [10, 10]);
  assert.deepEqual(alignRects(two, 'right').map((r) => r.x), [50, 40]);
  assert.deepEqual(alignRects(two, 'center').map((r) => r.x), [30, 25]);
  assert.deepEqual(alignRects(two, 'bottom').map((r) => r.y), [30, 30]);
  assert.deepEqual(alignRects(two, 'middle').map((r) => r.y), [20, 20]);
  assert.deepEqual(alignRects([R(10, 10, 20, 10)], 'center').map((r) => r.x), [40]);
});

test('distribute: equal gaps, the ends stay, order follows position not selection', async () => {
  const { distributeRects } = await load();
  const out = distributeRects([R(80, 0, 10, 5), R(0, 0, 10, 5), R(20, 0, 20, 5)], 'x');
  assert.deepEqual(out.map((r) => r.x), [80, 0, 35]);   // span 90, sizes 40, gap 25
  assert.deepEqual(distributeRects([R(0, 0, 1, 1), R(5, 0, 1, 1)], 'x').map((r) => r.x), [0, 5]);
});

test('layer order: front, back, forward, backward keep the selection together', async () => {
  const { reorder } = await load();
  assert.deepEqual(reorder(4, [1], 'front'), [0, 2, 3, 1]);
  assert.deepEqual(reorder(4, [2], 'back'), [2, 0, 1, 3]);
  assert.deepEqual(reorder(4, [1], 'forward'), [0, 2, 1, 3]);
  assert.deepEqual(reorder(4, [3], 'forward'), [0, 1, 2, 3]);
  assert.deepEqual(reorder(4, [1, 2], 'backward'), [1, 2, 0, 3]);
  assert.deepEqual(reorder(4, [0], 'backward'), [0, 1, 2, 3]);
});

test('paste: copies get NEW unique slots and ids, carry their words, and land offset', async () => {
  const { copyElements, pasteElements } = await load();
  const slide = { template: { elements: [{ slot: 'a', id: 'el_1', kind: 'head', box: { x: 1, y: 2, w: 3 } }] }, fields: { a: 'Hello' } };
  const clip = copyElements(slide, [0]);
  slide.template.elements[0].box.x = 50;                // the clipboard is a copy, not a reference
  const idx = pasteElements(slide, clip, 2);
  const idx2 = pasteElements(slide, clip, 4);
  const els = slide.template.elements;
  assert.deepEqual([idx, idx2], [[1], [2]]);
  assert.equal(new Set(els.map((e) => e.slot)).size, 3);
  assert.equal(new Set(els.map((e) => e.id)).size, 3);
  assert.equal(slide.fields[els[1].slot], 'Hello');
  assert.deepEqual(els[1].box, { x: 3, y: 4, w: 3 });
});

test('slot repair: twins get a new slot and a copy of the words; nothing else changes', async () => {
  const { repairSlots } = await load();
  const slide = { template: { elements: [
    { slot: 'title', kind: 'head', id: 'x' }, { slot: 'title', kind: 'body', id: 'x' }, { slot: 'other', kind: 'body' },
  ] }, fields: { title: 'Hi', other: 'There' } };
  assert.equal(repairSlots(slide), 2);
  const [a, b, c] = slide.template.elements;
  assert.equal(a.slot, 'title'); assert.notEqual(b.slot, 'title'); assert.equal(c.slot, 'other');
  assert.equal(slide.fields[b.slot], 'Hi'); assert.equal(slide.fields.title, 'Hi');
  assert.notEqual(a.id, b.id);
  assert.equal(repairSlots(slide), 0, 'idempotent');
});

test('history: undo and redo restore exactly; a new edit clears redo; slider bursts coalesce', async () => {
  const { createHistory } = await load();
  const h = createHistory(3);
  h.reset('A');
  h.record('B'); h.record('C');
  assert.equal(h.undo('C'), 'B'); assert.equal(h.undo('B'), 'A'); assert.equal(h.undo('A'), null);
  assert.equal(h.redo('A'), 'B'); assert.equal(h.redo('B'), 'C'); assert.equal(h.redo('C'), null);
  h.undo('C'); h.record('D');
  assert.equal(h.redo('D'), null, 'editing after an undo drops the redo branch');
  h.reset('0');
  h.record('1', { coalesce: 'v', now: 1000 }); h.record('2', { coalesce: 'v', now: 1100 }); h.record('3', { coalesce: 'v', now: 1200 });
  assert.equal(h.undo('3'), '0', 'one slider drag is one step');
  h.reset('a'); for (const s of ['b', 'c', 'd', 'e']) h.record(s);
  let n = 0; let cur = 'e'; while ((cur = h.undo(cur))) n++;
  assert.equal(n, 3, 'bounded');
});

test('history: an unrecorded change is recorded before undoing it', async () => {
  const { createHistory } = await load();
  const h = createHistory();
  h.reset('A');
  assert.equal(h.undo('B'), 'A');
  assert.equal(h.redo('A'), 'B');
});

test('a duplicated slide is a new, unpublished copy placed right after its original', async () => {
  const { duplicateSlide } = await load();
  const original = {
    id: 's_orig', name: 'Lobby', dwell_sec: 17, widget_id: 'w-published',
    template: {
      background: '#123456', background_content_id: 'img1', background_dim: 0.3, audio: { vo: 'a1', vo_volume: 0.5 },
      elements: [
        { id: 'el_a', slot: 'f_a', kind: 'head', box: { x: 5, y: 6, w: 50 }, style: { color: '#FF0000', size_cqw: 7 },
          motion: { animation: 'fade', delay: 0.4, duration: 0.9 } },
        { id: 'el_b', slot: 'f_b', kind: 'image', content_id: 'img2', box: { x: 60, y: 10, w: 30, h: 30 } },
        { slot: 'f_c', kind: 'body', box: { x: 5, y: 70, w: 80 } },
      ],
    },
    fields: { f_a: 'Welcome', f_c: 'Details' },
  };
  const slides = [{ id: 's_first', widget_id: 'w1', template: { elements: [] }, fields: {} }, original,
    { id: 's_last', widget_id: 'w3', template: { elements: [] }, fields: {} }];
  const before = JSON.stringify(original);

  const at = duplicateSlide(slides, 1, 'Lobby (copy)');
  assert.equal(at, 2);
  assert.equal(slides.length, 4);
  assert.deepEqual(slides.map((s) => s.id).filter((id) => id !== slides[2].id), ['s_first', 's_orig', 's_last'],
    'the copy did not land directly after its original');
  const copy = slides[2];

  // Nothing published carries over, and the identity is new.
  assert.equal(copy.widget_id, null, 'the copy kept the original\'s widget_id, so publishing it would overwrite the original');
  assert.notEqual(copy.id, original.id);
  assert.equal(new Set(slides.map((s) => s.id)).size, slides.length, 'slide ids are not unique in the deck');
  assert.equal(copy.name, 'Lobby (copy)');
  const origIds = original.template.elements.map((e) => e.id).filter(Boolean);
  for (const e of copy.template.elements) if (e.id != null) assert.ok(!origIds.includes(e.id), `element id ${e.id} was reused`);
  assert.equal(copy.template.elements[2].id, undefined, 'an element without an id was given one');

  // Everything the author made is the same.
  const strip = (s) => ({ ...s, id: 0, name: 0, widget_id: 0,
    template: { ...s.template, elements: s.template.elements.map((e) => ({ ...e, id: e.id == null ? e.id : 0 })) } });
  assert.deepEqual(strip(copy), strip(original));

  // ...and independent: editing the copy leaves the original untouched.
  copy.fields.f_a = 'Changed'; copy.template.elements[0].box.x = 99; copy.template.audio.vo = 'other';
  assert.equal(JSON.stringify(original), before, 'the copy shares objects with the original');

  assert.equal(duplicateSlide(slides, 9), -1);
  assert.equal(slides.length, 4);
});

test('#1093: a duplicated slide keeps its extra-shape layouts, as its own copy', async () => {
  const { duplicateSlide } = await load();
  const mk = () => [{ id: 's1', name: 'One', template: { elements: [{ slot: 'a', kind: 'body', box: { x: 1, y: 2, w: 3 } }] }, fields: {} }];
  const slides = mk();
  const shapes = { '9:16': { slides: { s1: { elements: { a: { x: 1, y: 2, w: 3, h: 4 } } } } }, '1:1': { slides: {} } };
  const before = JSON.stringify(shapes['9:16'].slides.s1);
  const at = duplicateSlide(slides, 0, 'One (copy)', shapes);
  assert.equal(at, 1);
  const copyId = slides[1].id;
  assert.notEqual(copyId, 's1');
  const rec = shapes['9:16'].slides;
  assert.deepEqual(rec[copyId], rec.s1);
  assert.notEqual(rec[copyId], rec.s1, 'the copy shares its override record with the original');
  assert.notEqual(rec[copyId].elements.a, rec.s1.elements.a);
  rec[copyId].elements.a.x = 50;
  assert.equal(JSON.stringify(rec.s1), before, 'the original override changed');
  assert.deepEqual(shapes['1:1'].slides, {}, 'a shape without an override for the slide gets none');

  // Without shapes it works exactly as before.
  const plain = mk();
  assert.equal(duplicateSlide(plain, 0, 'Copy'), 1);
  assert.equal(plain.length, 2);
  assert.equal(plain[1].name, 'Copy');
});

test('element groups: expand, group, ungroup, prune, and a pasted group is a new group', async () => {
  const A = await load();
  const el = (slot, group) => ({ slot, kind: 'body', box: { x: 10, y: 10, w: 10 }, ...(group ? { group } : {}) });
  const els = [el('a'), el('b'), el('c'), el('d')];
  assert.equal(A.canGroup(els, [0]), false, 'one element is not a group');
  assert.equal(A.canGroup(els, [0, 1]), true);
  assert.deepEqual(A.groupElements(els, [0, 1]), [0, 1]);
  const g = els[0].group;
  assert.ok(g && els[1].group === g && !els[2].group);
  assert.deepEqual(A.expandToGroups(els, [1]), [0, 1], 'a click on one member picks the group');
  assert.equal(A.canGroup(els, [0, 1]), false, 'already exactly one group');
  // Grouping a member with an outsider merges: the whole old group comes along.
  assert.deepEqual(A.groupElements(els, [1, 2]), [0, 1, 2]);
  assert.ok(els[0].group === els[2].group && els[0].group !== g, 'one new group');
  assert.equal(A.canUngroup(els, [3]), false);
  assert.deepEqual(A.ungroupElements(els, [2]), [0, 1, 2], 'ungroup frees the whole group');
  assert.ok(els.every((e) => !e.group));

  // Paste: the copies get a fresh group id, shared among themselves, never the originals'.
  const s = { template: { elements: [el('a', 'g1'), el('b', 'g1'), el('c')] }, fields: { a: 'A', b: 'B', c: 'C' } };
  const clip = A.copyElements(s, [0, 1]);
  const idx = A.pasteElements(s, clip, 2);
  const [p1, p2] = idx.map((i) => s.template.elements[i]);
  assert.ok(p1.group && p1.group === p2.group && p1.group !== 'g1');
  assert.equal(s.template.elements[0].group, 'g1', 'the originals keep theirs');

  // A lone survivor of a group (after a delete) drops the id.
  const left = [el('x', 'g9'), el('y')];
  A.pruneGroups(left);
  assert.ok(!left[0].group);
});

