#!/usr/bin/env node
'use strict';
/*
 * #1170: the README and the self-hosting guide show the server's systemd unit. They used to carry
 * their own copies, which drifted from the one the installers write. Now both are generated from
 * scripts/systemd/screentinker-server.service:
 *
 *   node scripts/systemd/sync-docs.js           rewrite the copies in place
 *   node scripts/systemd/sync-docs.js --check   exit 1 if a copy differs (server/test/systemd-units.test.js)
 *
 * render() is the JS twin of render-unit.sh; the test checks they agree.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const TEMPLATE = path.join(__dirname, 'screentinker-server.service');

/** Same rules as render-unit.sh: drop the header before [Unit], fill @KEY@, expand @ENV@. */
function render(template, values, env = [], extra = '') {
  let body = template.slice(template.indexOf('[Unit]'));
  for (const [k, v] of Object.entries(values)) body = body.split(`@${k}@`).join(v);
  const envLines = env.map((kv) => `Environment=${kv}\n`).join('') + extra;
  return body.replace(/^@ENV@\n/m, envLines);
}

// The README's optional settings, shown commented out under the unit's own Environment= lines.
const README_EXTRA = `# Lock down an internal / provisioned-only instance (all accounts created by your
# team). DISABLE_REGISTRATION closes self-service signup; first-user setup on an
# empty DB is still allowed, and the login page hides its "Create account" button
# to match. DISABLE_HOMEPAGE sends \`/\` straight to the app instead of the
# marketing landing page.
# Environment=DISABLE_REGISTRATION=true
# Environment=DISABLE_HOMEPAGE=true
# Environment=APP_URL=https://signage.yourcompany.com
# Environment=STRIPE_SECRET_KEY=sk_live_...
# Environment=STRIPE_WEBHOOK_SECRET=whsec_...
# Email alerts via Microsoft Graph - see Email Alerts section above for setup
# Environment=GRAPH_TENANT_ID=...
# Environment=GRAPH_CLIENT_ID=...
# Environment=GRAPH_CLIENT_SECRET=...
# Environment=GRAPH_SENDER_EMAIL=support@yourcompany.com
# Environment=GRAPH_SENDER_NAME=Your Brand
`;

const DOC_VALUES = { USER: 'screentinker', WORKDIR: '/opt/screentinker/server', NODE: '/usr/bin/node', NAME: 'screentinker' };

const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Each doc copy: the file, the text just before the unit, the text just after it, and its content. */
const COPIES = [
  {
    file: 'README.md',
    before: "sudo tee /etc/systemd/system/screentinker.service > /dev/null << 'EOF'\n",
    after: '\nEOF\n',
    content: (t) => render(t, DOC_VALUES, ['PORT=3001', 'SELF_HOSTED=true'], README_EXTRA).replace(/\n$/, ''),
  },
  {
    file: 'frontend/guides/self-hosted-digital-signage.html',
    before: '<pre><code data-unit="screentinker-server">',
    after: '</code></pre>',
    content: (t) => escHtml(render(t, DOC_VALUES, ['PORT=3001', 'SELF_HOSTED=true'],
      '# Optional: more settings, one KEY=value per line (see the README)\nEnvironmentFile=-/opt/screentinker/.env\n').replace(/\n$/, '')),
  },
];

/** [{ file, ok, expected, actual }] for every copy; never writes. */
function check() {
  const template = fs.readFileSync(TEMPLATE, 'utf8');
  return COPIES.map((c) => {
    const text = fs.readFileSync(path.join(ROOT, c.file), 'utf8');
    const a = text.indexOf(c.before);
    if (a < 0 || text.indexOf(c.before, a + 1) >= 0) return { file: c.file, ok: false, error: `anchor ${JSON.stringify(c.before)} must occur exactly once` };
    const start = a + c.before.length;
    const end = text.indexOf(c.after, start);
    if (end < 0) return { file: c.file, ok: false, error: 'no end anchor' };
    const expected = c.content(template);
    const actual = text.slice(start, end);
    return { file: c.file, ok: actual === expected, expected, actual, start, end, text };
  });
}

function sync() {
  for (const r of check()) {
    if (r.error) throw new Error(`${r.file}: ${r.error}`);
    if (r.ok) continue;
    fs.writeFileSync(path.join(ROOT, r.file), r.text.slice(0, r.start) + r.expected + r.text.slice(r.end));
    console.log(`updated ${r.file}`);
  }
}

module.exports = { render, check, COPIES, TEMPLATE };

if (require.main === module) {
  if (process.argv.includes('--check')) {
    const bad = check().filter((r) => !r.ok);
    for (const r of bad) console.error(`${r.file}: ${r.error || 'differs from scripts/systemd/screentinker-server.service; run node scripts/systemd/sync-docs.js'}`);
    process.exit(bad.length ? 1 : 0);
  }
  sync();
}
