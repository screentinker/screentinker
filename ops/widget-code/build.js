'use strict';
/*
 * Makes server/widget-code.json: every script our own widgets use, signed OFFLINE with the release key.
 *   node build.js            build the list and say what is in it (nothing signed)
 *   node build.js list.json  ...and write the unsigned list, for `ops/release-key.sh widget-code list.json`
 *   node build.js key.pem    ...or sign it here (tests: the real key is never given to this program, it starts a whole server)
 * It starts a throwaway server from this source, makes each widget with several different settings, and compares the pages: text
 * that is the same becomes the fixed part, a plain value that differs becomes a gap. Anything else that differs is a new entry.
 */
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..', '..'), SV = ROOT + '/server', acorn = require(SV + '/node_modules/acorn'), S = require(ROOT + '/signer/sig'), { value, fits } = require(ROOT + '/signer/pages');
const PORT = 4830, base = `http://127.0.0.1:${PORT}`, tmp = fs.mkdtempSync(os.tmpdir() + '/wcode-');
const samples = require('./samples'), { TAP_SCRIPT } = require(SV + '/lib/slide-tap');
/** The script cut at every plain value: [fixed, value, fixed, value, ... fixed]. */
function cut(js) {
  let ast = null; for (const sourceType of ['script', 'module']) try { ast = acorn.parse(js, { ecmaVersion: 'latest', sourceType, allowReturnOutsideFunction: true }); break; } catch { /* next */ }
  if (!ast) return [js];
  const plain = (n) => n && (n.type === 'Literal' ? !n.regex && !n.bigint : n.type === 'UnaryExpression' ? n.operator === '-' && n.argument.type === 'Literal' && typeof n.argument.value === 'number' : n.type === 'ArrayExpression' ? n.elements.every(plain) : n.type === 'ObjectExpression' && n.properties.every((p) => p.type === 'Property' && p.kind === 'init' && !p.method && !p.shorthand && !p.computed && plain(p.value)));
  const spans = []; (function walk(n, parent, key) { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach((x) => walk(x, parent, key));
    if (n.type && plain(n) && !(parent && parent.type === 'Property' && key === 'key') && value(js, n.start) === n.end) return spans.push([n.start, n.end]);
    for (const k of Object.keys(n)) if (k !== 'type') walk(n[k], n.type ? n : parent, k); })(ast, null, '');
  spans.sort((a, b) => a[0] - b[0]); const out = []; let i = 0; for (const [a, b] of spans) { out.push(js.slice(i, a), js.slice(a, b)); i = b; } out.push(js.slice(i)); return out;
}
(async () => {
  const lg = fs.openSync(tmp + '/log', 'w'), p = spawn(process.execPath, ['server.js'], { cwd: SV, stdio: ['ignore', lg, lg], env: { ...process.env, DATA_DIR: tmp + '/data', SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', PLUGINS_ENABLED: 'true', APP_URL: base } });
  try {
    for (let i = 0; ; i++) { try { if ((await fetch(base + '/api/status')).ok) break; } catch { /* not yet */ } if (p.exitCode !== null || i > 200) throw new Error('server did not start, see ' + tmp + '/log'); await new Promise((r) => setTimeout(r, 200)); }
    const reg = await (await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'code@lab.test', password: 'Aa1' + require('crypto').randomBytes(9).toString('hex') }) })).json(), H = { Authorization: 'Bearer ' + reg.token, 'Content-Type': 'application/json' };
    const { inlineOwnScripts } = require(SV + '/lib/widget-inline'), db = new (require(SV + '/node_modules/better-sqlite3'))(tmp + '/data/db/remote_display.db'), ws = db.prepare('SELECT id FROM workspaces LIMIT 1').get().id, groups = new Map(), used = {}, trouble = [];
    const take = (type, html) => { for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) { if (/json|src=/i.test(m[1])) continue; const parts = cut(m[2]), k = parts.filter((_, i) => i % 2 === 0).join('\u0000'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(parts); (used[type] ||= new Set()).add(k); } };
    // Fixed scripts that need no sample.
    for (const [k, v] of Object.entries(require(SV + '/lib/slide-render'))) if (typeof v === 'string' && /_SCRIPT$/.test(k) && !/__[A-Z]+__/.test(v)) take('slide', v); take('slide', TAP_SCRIPT); take('dashboards', require(SV + '/lib/bi/widget').signingSamples().join(''));
    for (const [type, config, q = ''] of samples) {
      // Straight into this throwaway database: some kinds can only be made together with a feed, a room or a queue.
      const id = require('crypto').randomUUID(); db.prepare('INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?,?,?,?,?,?)').run(id, reg.user.id, ws, type, type, JSON.stringify(config));
      const r = await fetch(`${base}/api/widgets/${id}/render?device=x&rev=1${q}`), html = inlineOwnScripts(await r.text(), base); if (r.status !== 200) { trouble.push(`${type}: HTTP ${r.status}`); continue; }
      take(type, html); }
    const scripts = [...groups.values()].map((all) => { const t = [all[0][0]]; for (let i = 1; i < all[0].length; i += 2) { const same = all.every((x) => x[i] === all[0][i]); if (same) t[t.length - 1] += all[0][i] + all[0][i + 1]; else t.push(all[0][i + 1]); } for (const x of all) if (!fits(t, x.join(''))) throw new Error('internal: a sample does not fit its own entry'); return t; });
    scripts.sort((a, b) => (a.join('\u0000') < b.join('\u0000') ? -1 : 1));
    for (const [t, ks] of Object.entries(used)) console.log(t.padEnd(24), ks.size, 'script(s)'); for (const t of trouble) console.log('SKIPPED ' + t);
    console.log(`${scripts.length} scripts, ${scripts.reduce((n, t) => n + t.length - 1, 0)} gaps`);
    const manifest = JSON.stringify({ v: 1, at: Date.now(), scripts }); if (/\.json$/.test(process.argv[2] || '')) { fs.writeFileSync(process.argv[2], manifest); console.log('written, not signed: ' + process.argv[2]); } else if (process.argv[2]) { fs.writeFileSync(SV + '/widget-code.json', JSON.stringify({ manifest, sig: S.sign('code', manifest, fs.readFileSync(process.argv[2], 'utf8')) }) + '\n'); console.log('signed: server/widget-code.json, ' + Math.round(manifest.length / 1024) + ' KB'); }
    db.close();
  } finally { p.kill('SIGKILL'); if (!process.exitCode) fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
