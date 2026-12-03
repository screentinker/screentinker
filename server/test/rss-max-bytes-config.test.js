'use strict';

// The RSS data source resolver used to cap feeds at a hard-coded 2 MB. Operators with a single,
// larger feed had no way to raise it without editing source. RSS_MAX_BYTES is now the knob; the
// resolver must read it at module load and apply the same value to both the outbound fetch and
// the in-memory parser (otherwise the parser silently truncates what the fetcher accepted).
//
// parseSize() (#233) returns the default on an unparseable value rather than 0 or NaN — a NaN or
// zero cap would reject every feed on the instance from a typo in an env file. The resolver must
// inherit that behaviour.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseSize } = require('../lib/parse-size');

const MB = 1024 * 1024;
const DEFAULT = 2 * MB;

test('parseSize on its own: a bare number is bytes', () => {
  assert.equal(parseSize('4194304', DEFAULT), 4194304);
  assert.equal(parseSize(4194304, DEFAULT), 4194304);
});

test('parseSize on its own: a suffix is understood', () => {
  assert.equal(parseSize('8MB', DEFAULT), 8 * MB);
  assert.equal(parseSize('16mb', DEFAULT), 16 * MB);
});

test('parseSize on its own: an unparseable value falls back to the default', () => {
  for (const bad of ['nonsense', 'MB', '-5MB', '0', '0MB', '', '   ', null, undefined, NaN, {}]) {
    const v = parseSize(bad, DEFAULT);
    assert.equal(v, DEFAULT, `${JSON.stringify(bad)} should fall back`);
    assert.ok(Number.isFinite(v) && v > 0);
  }
});

test('THE BUG: the resolver used to ship a hard-coded 2 MB', () => {
  // A regression here would break every existing install that relies on the default.
  delete process.env.RSS_MAX_BYTES;
  delete require.cache[require.resolve('../lib/data-sources/rss-resolver')];
  const rss = require('../lib/data-sources/rss-resolver');
  assert.equal(rss.RSS_MAX_BYTES, DEFAULT);
  assert.equal(typeof rss.RSS_MAX_BYTES, 'number');
});

test('config honours the env var end to end', () => {
  process.env.RSS_MAX_BYTES = '8MB';
  delete require.cache[require.resolve('../lib/data-sources/rss-resolver')];
  const rss = require('../lib/data-sources/rss-resolver');
  assert.equal(rss.RSS_MAX_BYTES, 8 * MB);
  assert.equal(typeof rss.RSS_MAX_BYTES, 'number');
  delete process.env.RSS_MAX_BYTES;
});

test('an unparseable RSS_MAX_BYTES falls back, it does not become 0 or NaN', () => {
  for (const bad of ['nonsense', 'MB', '-5MB', '0', '0MB', '']) {
    process.env.RSS_MAX_BYTES = String(bad);
    delete require.cache[require.resolve('../lib/data-sources/rss-resolver')];
    const rss = require('../lib/data-sources/rss-resolver');
    assert.equal(rss.RSS_MAX_BYTES, DEFAULT, `RSS_MAX_BYTES=${JSON.stringify(bad)} should fall back`);
    assert.ok(Number.isFinite(rss.RSS_MAX_BYTES) && rss.RSS_MAX_BYTES > 0);
  }
  delete process.env.RSS_MAX_BYTES;
});

test('the constant is exported so tests and operators can introspect it', () => {
  delete process.env.RSS_MAX_BYTES;
  delete require.cache[require.resolve('../lib/data-sources/rss-resolver')];
  const rss = require('../lib/data-sources/rss-resolver');
  assert.ok(Object.prototype.hasOwnProperty.call(rss, 'RSS_MAX_BYTES'));
  assert.ok(Object.prototype.hasOwnProperty.call(rss, 'DEFAULT_RSS_MAX_BYTES'));
  assert.equal(rss.DEFAULT_RSS_MAX_BYTES, DEFAULT);
});
