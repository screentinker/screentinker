#!/usr/bin/env node
/**
 * Emergency admin access for self-hosted ScreenTinker.
 * Run this on the server to get a temporary admin login token.
 *
 *   node scripts/reset-admin.js              mint a one-hour, single-use token
 *   node scripts/reset-admin.js --list       show every unexpired grant, used or not
 *   node scripts/reset-admin.js --revoke-all revoke every grant (and the sessions made from them)
 *
 * The token is backed by a row in `recovery_grants`, which is what makes it revocable
 * (--revoke-all, rather than rotating JWT_SECRET and logging everyone out), enumerable
 * (--list), and single-use: its first request consumes it (lib/recovery-grant.js redeemOnce).
 * That first request may be POST /api/auth/recovery/session, which returns a session token
 * good until the same expiry, for the dashboard.
 *
 * Inside the Docker image the working directory is /app/server, so this is
 * `node ../scripts/reset-admin.js`; the commands it prints use the path it was started with.
 *
 * The token is written to a 0600 file rather than printed. It used to go to stdout, which
 * under systemd or Docker means journald / the log driver captured a live admin credential
 * and kept it long past the token's own lifetime.
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const config = require(path.join(__dirname, '..', 'server', 'config'));
const jwt = require(path.join(__dirname, '..', 'server', 'node_modules', 'jsonwebtoken'));
const grants = require(path.join(__dirname, '..', 'server', 'lib', 'recovery-grant'));

const arg = process.argv[2];
// This script as it was started (relative to the working directory when that is shorter), so the
// printed commands work where they are pasted: `../scripts/reset-admin.js` in the Docker image.
const self = (() => {
  const abs = path.resolve(process.argv[1] || __filename);
  const rel = path.relative(process.cwd(), abs);
  return rel && rel.length < abs.length ? rel : abs;
})();
const iso = (t) => new Date(t * 1000).toISOString();

if (arg === '--list') {
  const rows = grants.listOutstanding();
  if (!rows.length) { console.log('No unexpired recovery grants.'); process.exit(0); }
  console.log(`${rows.length} unexpired recovery grant(s):`);
  for (const r of rows) {
    const used = r.used_at ? `USED ${iso(r.used_at)} from ${r.source_ip || '-'}` : 'unused';
    console.log(`  ${r.jti}  minted ${iso(r.created_at)}  expires ${iso(r.expires_at)}  ${used}  by ${r.minted_by || '-'}`);
  }
  console.log(`Revoke them all: node ${self} --revoke-all`);
  process.exit(0);
}

if (arg === '--revoke-all') {
  const n = grants.revokeAll();
  console.log(`Revoked ${n} recovery grant(s). Every recovery token and recovery session is now dead.`);
  process.exit(0);
}

const TTL_SEC = 60 * 60;
const mintedBy = `${os.userInfo().username}@${os.hostname()} pid:${process.pid}`;
const { jti, expiresAt } = grants.mint({ ttlSec: TTL_SEC, mintedBy, note: 'reset-admin.js' });

// `jti` is what middleware/auth.js looks up; without a matching grant the token is refused.
const token = jwt.sign(
  { id: 'recovery-' + jti, email: 'admin@localhost', role: 'admin', recovery: true, jti },
  config.jwtSecret,
  { expiresIn: TTL_SEC }
);

const outFile = path.join(config.certsDir, `recovery-${jti}.token`);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, token + '\n', { mode: 0o600 });
try { fs.chmodSync(outFile, 0o600); } catch { /* best effort on exotic filesystems */ }

const port = config.port || 3001;

console.log(`
╔══════════════════════════════════════════════════╗
║         ScreenTinker Admin Recovery              ║
╠══════════════════════════════════════════════════╣
║  A single-use admin token has been generated.    ║
║  Its first request uses it up (1 hour at most).  ║
╚══════════════════════════════════════════════════╝

  grant id : ${jti}
  expires  : ${new Date(expiresAt * 1000).toISOString()}
  token    : ${outFile}   (mode 0600 — deliberately NOT printed here)

The token works for ONE request. Trade it for a session token (good until the time
above, for as many requests as you need):

  TOKEN="$(curl -s -X POST -H "Authorization: Bearer $(cat ${outFile})" \\
    http://localhost:${port}/api/auth/recovery/session | sed -n 's/.*"token":"\\([^"]*\\)".*/\\1/p')"
  curl -H "Authorization: Bearer $TOKEN" http://localhost:${port}/api/devices

Or in the browser console on your instance (paste the file contents for <token>):

  fetch('/api/auth/recovery/session', { method: 'POST', headers: { Authorization: 'Bearer <token>' } })
    .then((r) => r.json()).then((j) => { localStorage.setItem('token', j.token); location.reload(); });

When you are done, or if you think it leaked:

  node ${self} --revoke-all
  rm -f ${outFile}
`);
