'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { slideWidgetSources } = require('../lib/slide-widget-sources');

function setup(t) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE slide_decks (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, doc TEXT, published_widget_ids TEXT)');
  const insert = db.prepare('INSERT INTO slide_decks VALUES (?, ?, ?, ?, ?)');
  const deck = (id, ws, ids, published = ids) => {
    const slides = ids.map((widget_id, i) => ({ id: 's' + i, widget_id }));
    insert.run(id, ws, 'News', JSON.stringify({ slides }), JSON.stringify(published));
  };
  return { db, deck };
}

test('only current slides published by the matching workspace can be linked', (t) => {
  const { db, deck } = setup(t);
  deck('mine', 'a', ['new', 'two', 'one', 'copied'], ['one', 'two', 'removed']);
  deck('theirs', 'b', ['one', 'copied', 'other']);
  const sources = slideWidgetSources(db, 'a', ['one', 'one', 'new', 'copied', 'removed', 'other']);
  assert.deepEqual([...sources], [['one', {
    deck_id: 'mine', deck_name: 'News', slide_id: 's2', number: 3, count: 4,
  }]]);
  assert.equal(slideWidgetSources(db, null, ['one']).size, 0);
});

test('missing, corrupt and ambiguous sources never produce a guessed link', (t) => {
  const { db, deck } = setup(t);
  deck('first', 'a', ['shared', 'valid']);
  deck('second', 'a', ['shared']);
  db.exec("INSERT INTO slide_decks VALUES ('broken', 'a', 'Broken', '{}', 'invalid')");
  db.exec(`INSERT INTO slide_decks VALUES ('empty', 'a', 'Empty', 'null', '["valid"]')`);
  const sources = slideWidgetSources(db, 'a', ['shared', 'missing', 'valid']);
  assert.equal(sources.get('shared'), null);
  assert.equal(sources.has('missing'), false);
  assert.equal(sources.get('valid').deck_id, 'first');
});
