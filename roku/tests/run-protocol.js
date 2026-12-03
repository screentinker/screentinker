#!/usr/bin/env node
'use strict';
/*
 * Protocol tests for the Roku player, run in brs-node (Node 22):
 *
 *   node roku/tests/run-protocol.js            unit tests of the Engine.IO/socket.io codec + helpers
 *   node roku/tests/run-protocol.js --e2e      …plus the end-to-end run against a real server
 *
 * The end-to-end run starts THIS checkout's server (server/server.js, or SERVER_DIR) through
 * lib/st-server.js (a free port from the OS, a throwaway DATA_DIR, and a wait for the server to
 * answer, by the clock), creates an admin, runs tests/brs/e2e_main.brs — the Roku's own
 * codec doing a real Engine.IO long-poll session — pairs the code it registers with through the
 * dashboard API, and then checks what the server recorded about the display.
 *
 * Env: BRS_CLI (brs-node's bin/brs.cli.js), NODE_FOR_SERVER (node used for the server; the
 * server's own tests run on Node 20).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { start } = require('./lib/st-server');

const ROKU = path.resolve(__dirname, '..');
const BRS_CLI = process.env.BRS_CLI || [
  path.join(ROKU, 'node_modules/brs-node/bin/brs.cli.js'),
].find((p) => fs.existsSync(p));
if (!BRS_CLI) { console.error('brs-node not found: npm install in roku/ (see tests/README.md)'); process.exit(2); }

let failures = 0;

function runUnit() {
  const files = ['source/lib/util.brs', 'source/lib/engineio.brs', 'tests/brs/engineio_test.brs'].map((f) => path.join(ROKU, f));
  const r = spawnSync(process.execPath, [BRS_CLI, '--no-sg', '-c', '0', ...files], { encoding: 'utf8' });
  const out = (r.stdout || '') + (r.stderr || '');
  for (const l of out.split('\n')) if (l.startsWith('FAIL')) console.log(l);
  const done = out.match(/DONE (\d+) (\d+)/);
  if (!done) { console.log(out); console.log('FAIL codec tests did not finish'); failures++; return; }
  console.log(`codec: ${done[1]} passed, ${done[2]} failed`);
  failures += Number(done[2]);
}

async function runE2E() {
  /*
   * ⚠️ WAIT FOR THE SERVER BY THE CLOCK (lib/st-server.js), NOT BY A COUNT OF TRIES. This used its
   * own loop of 80 x 500 ms that gave up silently after ~40 s of refused connections, and the next
   * call failed with a bare "FAIL e2e: fetch failed" (CI 2026-12-02/03, three times, each 40.1 s
   * after the codec line). Each server log dumped there ends with the listening banner, so the
   * server came up at about the moment the loop gave up. Why the boot was that slow or blocked is
   * not known. Candidates: server/lib/preflight-deps.js runs synchronous npm checks before listen
   * (CI does not set ST_SKIP_DEP_PREFLIGHT), or the old port picker: a "random" 3500-3899 that was
   * 3659 in all three failures. start() covers both: a port from the OS, a 150 s wait, and it logs
   * the boot time plus any [preflight] lines so the next slow boot shows its cause.
   * simHeartbeat: false keeps the production ping/pong, which this run checks ("heartbeat acked").
   */
  let srv = null;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'st-roku-pkg-'));
  try {
    srv = await start({ simHeartbeat: false });
    const base = srv.base;
    await srv.admin();
    const code = String(100000 + crypto.randomInt(900000));

    fs.mkdirSync(path.join(root, 'source'), { recursive: true });
    for (const f of ['util.brs', 'engineio.brs']) fs.copyFileSync(path.join(ROKU, 'source/lib', f), path.join(root, 'source', f));
    fs.copyFileSync(path.join(ROKU, 'tests/brs/e2e_main.brs'), path.join(root, 'source/main.brs'));
    const caps = require(path.join(ROKU, 'tests/capabilities.json'));
    fs.writeFileSync(path.join(root, 'e2e.json'), JSON.stringify({ server: base, pairing_code: code, capabilities: caps }));

    // brs-node resolves pkg:/ against --root, and wants the source files RELATIVE to it.
    fs.writeFileSync(path.join(root, 'manifest'), 'title=e2e\nmajor_version=0\nminor_version=1\nbuild_version=1\n');
    const brs = spawn(process.execPath, [BRS_CLI, '--no-sg', '-c', '0', '--root', root, ...fs.readdirSync(path.join(root, 'source')).map((f) => 'source/' + f)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = [];
    let pairedVia = null;
    let deviceId = null;
    const finished = new Promise((resolve) => {
      let buf = '';
      const onData = async (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          lines.push(line);
          console.log('  roku> ' + line);
          const m = line.match(/^REGISTERED (\S+) (\S*)/);
          if (m && !pairedVia) {
            deviceId = m[1];
            pairedVia = 'pending';
            try {
              await srv.api('/provision/pair', { method: 'POST', body: JSON.stringify({ pairing_code: code, name: 'Lobby Roku', browser_timezone: 'America/Chicago' }) });
              pairedVia = 'api';
            } catch (e) { console.log('FAIL pairing through the dashboard API: ' + e.message); failures++; }
          }
        }
      };
      brs.stdout.on('data', onData);
      brs.stderr.on('data', onData);
      brs.on('exit', resolve);
    });
    const timer = setTimeout(() => brs.kill('SIGKILL'), 150000);
    await finished;
    clearTimeout(timer);

    const need = ['STEP open', 'STEP connected', 'REGISTERED', 'STEP paired', 'STEP playlist', 'STEP heartbeat acked', 'DONE'];
    for (const n of need) {
      if (!lines.some((l) => l.startsWith(n))) { console.log(`FAIL e2e step missing: ${n}`); failures++; }
    }
    for (const l of lines) if (l.startsWith('FAIL')) failures++;

    if (deviceId) {
      const devices = await srv.api('/devices');
      const list = Array.isArray(devices) ? devices : (devices.devices || []);
      const d = list.find((x) => x.id === deviceId);
      if (!d) { console.log('FAIL the paired Roku is not in the device list'); failures++; }
      else {
        console.log(`  server> name=${d.name} status=${d.status} platform=${d.platform} client_type=${d.client_type} platform_family=${d.platform_family}`);
        if (d.status !== 'online') { console.log('FAIL device is not online'); failures++; }
        if (d.client_type !== undefined && d.client_type !== 'roku') { console.log('FAIL client_type was not kept as roku'); failures++; }
      }
    }
    console.log(`e2e: ${failures ? 'FAILED' : 'passed'}`);
  } catch (e) {
    console.log('FAIL e2e: ' + e.message);
    if (srv) console.log(srv.log().slice(-2000));
    failures++;
  } finally {
    if (srv) await srv.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

(async () => {
  runUnit();
  if (process.argv.includes('--e2e')) await runE2E();
  process.exit(failures ? 1 : 0);
})();
