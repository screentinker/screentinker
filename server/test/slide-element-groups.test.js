'use strict';
/*
 * Element groups survive a save (lib/slide-deck.js rebuilds every element key by key, so anything
 * it does not name is dropped), a bad id is dropped, and an ungrouped slide keeps its exact shape.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeDeck } = require('../lib/slide-deck');
const { normalizeSlide } = require('../lib/slide-render');

const deck = (elements) => normalizeDeck({ slides: [{ id: 's1', template: { elements }, fields: { a: 'A', b: 'B' } }] });
const box = { x: 10, y: 10, w: 20 };

test('a group id survives a save; a bad one is dropped; no group means no key', () => {
  const d = deck([
    { slot: 'a', kind: 'body', box, group: 'g_abc12' },
    { slot: 'b', kind: 'body', box, group: 'x" onmouseover="alert(1)' },
    { slot: 'c', kind: 'body', box },
  ]);
  const els = d.slides[0].template.elements;
  assert.equal(els[0].group, 'g_abc12');
  assert.ok(!('group' in els[1]), 'an id with quotes or spaces is dropped');
  assert.ok(!('group' in els[2]), 'no group, no key: the stored shape is unchanged');
  // Saving again is stable.
  assert.deepEqual(normalizeDeck(d).slides[0].template.elements, els);
});

test('the renderer accepts a grouped element and draws the same page as without the group', () => {
  const { renderSlideHtml } = require('../lib/slide-render');
  const page = (el) => renderSlideHtml({ template: { elements: [el] }, fields: { a: 'Hi' } });
  const a = page({ slot: 'a', kind: 'body', box });
  const b = page({ slot: 'a', kind: 'body', box, group: 'g1' });
  assert.equal(a, b);
});
