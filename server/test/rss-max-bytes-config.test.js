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

/* The resolver used to cap feeds at a hard-coded 2 MB and never exposed a knob. After
 * RSS_MAX_BYTES, the value flows through to the outbound fetch. The fetcher stub below captures
 * what the resolver actually passes; asserting only on the exported constant would let a future
 * refactor break the wire without any test failing. */

const MINIMAL_RSS = '<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title></channel></rss>';

test('resolveRss passes RSS_MAX_BYTES to the fetcher (default)', async () => {
  delete process.env.RSS_MAX_BYTES;
  delete require.cache[require.resolve('../lib/data-sources/rss-resolver')];
  const rss = require('../lib/data-sources/rss-resolver');
  let captured;
  const fetcher = async (url, opts) => {
    captured = { url, opts };
    return { text: MINIMAL_RSS, contentType: 'application/rss+xml', status: 200 };
  };
  await rss.resolveRss({ url: 'https://example.com/feed.xml' }, { fetcher });
  assert.equal(captured.opts.maxBytes, DEFAULT);
});

test('resolveRss passes RSS_MAX_BYTES to the fetcher (env override)', async () => {
  process.env.RSS_MAX_BYTES = '8MB';
  delete require.cache[require.resolve('../lib/data-sources/rss-resolver')];
  const rss = require('../lib/data-sources/rss-resolver');
  let captured;
  const fetcher = async (url, opts) => {
    captured = { url, opts };
    return { text: MINIMAL_RSS, contentType: 'application/rss+xml', status: 200 };
  };
  await rss.resolveRss({ url: 'https://example.com/feed.xml' }, { fetcher });
  assert.equal(captured.opts.maxBytes, 8 * MB);
  delete process.env.RSS_MAX_BYTES;
});

/* Hard upper bound: a typo like RSS_MAX_BYTES=1TB would otherwise let any chosen feed URL make
 * this server buffer to V8's string limit per sync. The cap clamps to a sane value and warns. */

test('RSS_MAX_BYTES above the cap is clamped to 32 MB and warns', () => {
  const orig = console.warn;
  const seen = [];
  console.warn = (msg) => seen.push(String(msg));
  try {
    process.env.RSS_MAX_BYTES = '64MB';
    delete require.cache[require.resolve('../lib/data-sources/rss-resolver')];
    const rss = require('../lib/data-sources/rss-resolver');
    assert.equal(rss.RSS_MAX_BYTES, 32 * MB);
    assert.ok(seen.length >= 1, 'expected a console.warn when clamping');
    assert.match(seen[0], /clamp/i);
    assert.match(seen[0], /32|33554432/);
  } finally {
    console.warn = orig;
    delete process.env.RSS_MAX_BYTES;
  }
});

test('RSS_MAX_BYTES at or below the cap is not clamped and does not warn', () => {
  const orig = console.warn;
  const seen = [];
  console.warn = (msg) => seen.push(String(msg));
  try {
    process.env.RSS_MAX_BYTES = '32MB';
    delete require.cache[require.resolve('../lib/data-sources/rss-resolver')];
    const rss = require('../lib/data-sources/rss-resolver');
    assert.equal(rss.RSS_MAX_BYTES, 32 * MB);
    assert.equal(seen.length, 0, 'no warning when value is at the cap');
  } finally {
    console.warn = orig;
    delete process.env.RSS_MAX_BYTES;
  }
});

/* The size-limit error in lib/data-sources/http.js used to round to whole MB, so a 256 KB cap
 * read "larger than 0 MB". formatBytes() falls back to KB below 1 MB. */

const { formatBytes } = require('../lib/data-sources/http');

test('formatBytes: a sub-MB cap shows KB, never collapses to "0 MB"', () => {
  assert.equal(formatBytes(256 * 1024), '256 KB');
  assert.equal(formatBytes(512 * 1024), '512 KB');
  assert.equal(formatBytes(1), '0 KB');
  assert.notEqual(formatBytes(256 * 1024), '0 MB');
});

test('formatBytes: 1 MB and above stay in MB', () => {
  assert.equal(formatBytes(1024 * 1024), '1 MB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2 MB');
  assert.equal(formatBytes(8 * 1024 * 1024), '8 MB');
  assert.equal(formatBytes(32 * 1024 * 1024), '32 MB');
});
