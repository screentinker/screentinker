'use strict';

/*
 * #993: a real ScreenTinker server with an LDAP org provider pointed at test/helpers/fake-ldap.js
 * over LDAPS (a per-run certificate, pinned as the provider's CA), and acme.test verified.
 * Shared by the directory tests that need the HTTP side and a directory that counts binds.
 */

const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./free-port');
const { fakeLdap, SERVICE_DN, SERVICE_PW } = require('./fake-ldap');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startLdapServer({ prefix, bindDelayMs = 0, provider = {} } = {}) {
  const f = { };
  f.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'ldap-fx-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-keyout', path.join(f.dataDir, 'k.pem'), '-out', path.join(f.dataDir, 'c.pem'), '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  const cert = fs.readFileSync(path.join(f.dataDir, 'c.pem'));
  f.dir = await fakeLdap({ key: fs.readFileSync(path.join(f.dataDir, 'k.pem')), cert, mode: 'ldaps', bindDelayMs });

  const PORT = await freePort();
  f.base = `http://127.0.0.1:${PORT}`;
  f.log = path.join(f.dataDir, 'server.log');
  const logFd = fs.openSync(f.log, 'a');
  f.proc = spawn(process.execPath, [path.join(__dirname, '..', '..', 'server.js')], {
    env: { ...process.env, DATA_DIR: f.dataDir, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', APP_URL: f.base, OUTBOUND_ALLOW_HOSTS: '127.0.0.1,localhost' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(f.base + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(f.log, 'utf8').slice(-2000));

  const db = () => new (require('better-sqlite3'))(path.join(f.dataDir, 'db', 'remote_display.db'));
  f.q1 = (sql, ...a) => { const r = db(); try { return r.prepare(sql).get(...a); } finally { r.close(); } };
  f.run = (sql, ...a) => { const r = db(); try { return r.prepare(sql).run(...a); } finally { r.close(); } };
  f.api = async (p, opts = {}) => {
    const r = await fetch(f.base + p, { redirect: 'manual', ...opts });
    const text = await r.text();
    let body; try { body = JSON.parse(text); } catch { body = text; }
    return { status: r.status, body, text, headers: r.headers };
  };
  f.json = (body, token, method = 'POST') => ({
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const reg = await f.api('/api/auth/register', f.json({ email: 'owner@example.test', password: 'Passw0rd123', name: 'Owner' }));
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  f.admin = { token: reg.body.token, id: reg.body.user.id };
  f.run('UPDATE users SET email_verified = 1 WHERE id = ?', f.admin.id);
  f.org = f.q1('SELECT organization_id FROM workspaces WHERE id = ?', reg.body.current_workspace_id).organization_id;
  const p = await f.api(`/api/organizations/${f.org}/sso`, f.json({
    kind: 'ldap', name: 'Acme', email_domains: 'acme.test', url: `ldaps://127.0.0.1:${f.dir.port}`, ca_cert: cert.toString(),
    bind_dn: SERVICE_DN, bind_password: SERVICE_PW, search_base: 'ou=people,dc=acme,dc=test', ...provider,
  }, f.admin.token));
  assert.equal(p.status, 201, JSON.stringify(p.body));
  f.provider = p.body;
  f.run('UPDATE org_sso_domains SET verified_at = ? WHERE provider_id = ?', Math.floor(Date.now() / 1000), f.provider.id);
  f.login = (email, password) => f.api('/api/auth/ldap/login', f.json({ email, password }));
  f.stop = () => {
    if (f.proc) f.proc.kill('SIGKILL');
    f.dir.close();
    try { fs.rmSync(f.dataDir, { recursive: true, force: true }); } catch { /* */ }
  };
  return f;
}

module.exports = { startLdapServer };
