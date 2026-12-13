'use strict';
/*
 * Plan figures on the marketing pages come from the plans table (lib/plan-copy.js), never from
 * text typed into the page. Pro went from 15 to 22 screens in the Platform admin while some fifty
 * pages still said 15; these tests keep that from happening again.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const planCopy = require('../lib/plan-copy');
const { VENDORS } = require('../lib/competitor-prices');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');

function marketingPages() {
  const out = [];
  const walk = (dir, depth) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.name === 'vendor' || d.name === 'js') continue;
      const f = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < 1) walk(f, depth + 1); continue; }
      if (d.name.endsWith('.html')) out.push(f);
    }
  };
  walk(FRONTEND, 0);
  return out;
}

/* The plans a fresh install seeds (db/schema.sql), so a token naming a plan that does not exist fails. */
function seedPlans() {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  const out = {};
  const block = sql.slice(sql.indexOf('INSERT OR IGNORE INTO plans'));
  for (const m of block.matchAll(/\('([a-z]+)',\s*'[^']*',\s*'[^']*',\s*(-?\d+),\s*(-?\d+),\s*\d+,\s*\d+,\s*\d+,\s*([\d.]+),\s*([\d.]+)/g)) {
    out[m[1]] = { id: m[1], max_devices: Number(m[2]), max_storage_mb: Number(m[3]), price_monthly: Number(m[4]), price_yearly: Number(m[5]) };
  }
  return out;
}
// What screentinker.com's plans were on 2026-12-07.
const HOSTED = {
  free: { id: 'free', max_devices: 1, max_storage_mb: 500, price_monthly: 0, price_yearly: 0 },
  starter: { id: 'starter', max_devices: 8, max_storage_mb: 5120, price_monthly: 39, price_yearly: 389 },
  pro: { id: 'pro', max_devices: 22, max_storage_mb: 20480, price_monthly: 99, price_yearly: 989 },
  business: { id: 'business', max_devices: 50, max_storage_mb: 102400, price_monthly: 199, price_yearly: 1989 },
};

test('values are formatted as people write them', () => {
  const f = (t, p = HOSTED) => planCopy.fill(t, p);
  assert.equal(f('{{plan:pro.screens}}'), '22');
  assert.equal(f('{{plan:pro.monthly}} / {{plan:pro.yearly}} / {{plan:business.yearly}}'), '$99 / $989 / $1,989');
  assert.equal(f('{{plan:pro.storage}} {{plan:free.storage}}'), '20 GB 500 MB');
  assert.equal(f('{{plan:business.per_screen}}'), '$3.31', 'the same rounding as the pricing card (toFixed)');
  assert.equal(f('{{plan:pro.monthly_number}}'), '99');
  // Competitors: their published per-screen rates times OUR plan's screens.
  assert.equal(f('{{rival:yodeck.year@pro}}'), `$${(8 * 22 * 12).toLocaleString('en-US')}–${(12 * 22 * 12).toLocaleString('en-US')}`);
  assert.equal(f('{{rival:optisigns.rate}}'), '$9–13.50');
  assert.equal(f('{{rival:screencloud.top_year@pro}}'), '$7,920');
  assert.equal(f('{{rival:yodeck.month@10}}'), '$80–120');
  // From 13 screens Yodeck's cheapest rate costs more than Pro's $99 a month.
  assert.equal(f('{{crossover:yodeck}}'), '13');
  assert.ok(13 * VENDORS.yodeck.low > 99 && 12 * VENDORS.yodeck.low <= 99);
  // A plan edit is a page edit.
  assert.equal(f('{{plan:pro.screens}}', { ...HOSTED, pro: { ...HOSTED.pro, max_devices: 30 } }), '30');
  // An unanswerable token is a gap, never the token itself.
  assert.equal(f('a{{plan:nope.screens}}b'), 'ab');
});

test('every token on every page resolves, against the seeded plans and the hosted ones', () => {
  const seeded = seedPlans();
  for (const id of ['free', 'starter', 'pro']) assert.ok(seeded[id], `schema.sql seeds ${id}`);
  // business is not seeded: lib/plan-copy.js falls back to the hosted plan for it.
  assert.equal(planCopy.fill('{{plan:business.screens}}', seeded), String(planCopy.FALLBACK_PLANS.business.max_devices));
  let count = 0;
  for (const file of marketingPages()) {
    const html = fs.readFileSync(file, 'utf8');
    for (const tok of new Set(planCopy.tokens(html))) {
      count++;
      const [, kind, body] = /\{\{(\w+):(.+)\}\}/.exec(tok);
      for (const plans of [seeded, HOSTED]) {
        assert.notEqual(planCopy.resolve(kind, body, plans), null, `${path.relative(FRONTEND, file)}: ${tok}`);
      }
    }
  }
  assert.ok(count >= 20, `${count} distinct tokens found: the pages are using them`);
});

test('no screen count or price for our plans is typed into a page by hand', () => {
  // The phrases the pages used before; any of them coming back means a figure that will go stale.
  const STALE = [
    /up to \d+ screens/i, /\b\d+ screens for a year/i, /Pricing for \d+ devices/i, /\$\d+(\.\d+)?\/mo (Pro|Starter)/,
    /Pro at \$\d+/, /Starter at \$\d+/, /\(\d+ displays\)/, /\d+ device, \d+ ?MB/i, /up to \d+ on Pro/,
  ];
  for (const file of marketingPages()) {
    if (file.includes(`${path.sep}legal${path.sep}`)) continue; // contract text, reviewed separately
    const text = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const re of STALE) {
      const m = re.exec(text);
      assert.equal(m, null, `${path.relative(FRONTEND, file)}: "${m && m[0]}" is typed by hand; use a {{plan:...}} token`);
    }
  }
});

test('titles and meta descriptions carry no tokens (the SEO tests measure them as written)', () => {
  for (const file of marketingPages()) {
    const head = fs.readFileSync(file, 'utf8').split('</head>')[0].replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
    assert.equal(planCopy.tokens(head).length, 0, `${path.relative(FRONTEND, file)} has a token in <head> outside JSON-LD`);
  }
});

test('the server fills the pages, the hubs and the .md renditions from the plans table', async () => {
  const { startServer } = require('./helpers/web-player-e2e');
  // The hosted cloud: a self-hosted server sends its homepage to the app (server.js selfHostedHome).
  const srv = await startServer('plan-copy', { PLAN_COPY_TTL_MS: '0', SELF_HOSTED: 'false' });
  try {
    const get = async (p) => { const r = await fetch(srv.base + p); return { status: r.status, type: r.headers.get('content-type'), cc: r.headers.get('cache-control'), body: await r.text() }; };
    const plans = await (await fetch(srv.base + '/api/subscription/plans')).json();
    const pro = plans.find((p) => p.id === 'pro');
    for (const p of ['/', '/compare/yodeck-alternative.html', '/guides/what-is-digital-signage.html', '/guides/', '/guides/what-is-digital-signage.html.md']) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assert.ok(!/\{\{(plan|rival|crossover):/.test(r.body), `${p} still shows a token`);
    }
    const home = await get('/');
    assert.match(home.type, /text\/html/);
    assert.equal(home.cc, 'no-cache', 'the same caching as the static pages');
    assert.ok(home.body.includes(`up to ${pro.max_devices} screens`), 'the trial line names the Pro plan\'s screens');

    // A plan edit shows on the next request.
    const Database = require('better-sqlite3');
    const db = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
    db.prepare("UPDATE plans SET max_devices = 37 WHERE id = 'pro'").run();
    db.close();
    assert.ok((await get('/')).body.includes('up to 37 screens'));
    assert.ok((await get('/compare/yodeck-alternative.html')).body.includes('Pricing for 37 devices'));
    assert.ok((await get('/guides/what-is-digital-signage.html.md')).body.includes('37 devices'));
  } finally {
    srv.stop();
  }
});
