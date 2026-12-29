'use strict';

/*
 * #993: a tiny LDAP server for tests, just enough of RFC 4511 for lib/ldap-auth.js: StartTLS or
 * LDAPS, simple bind, a subtree search that returns one fixed entry, and unbind. It records every
 * user bind, so a test can count exactly how many password attempts reached "the directory".
 *
 *   const dir = await fakeLdap({ key, cert, mode: 'ldaps' | 'starttls', bindDelayMs })
 *   dir.port, dir.userBinds (array of { dn, password }), dir.connections, dir.close()
 */

const net = require('node:net');
const tls = require('node:tls');

const SERVICE_DN = 'cn=svc,dc=acme,dc=test';
const SERVICE_PW = 'service-pw';
const USER_DN = 'uid=pat,ou=people,dc=acme,dc=test';
const USER_PW = 'Pat-Directory-Pw-77';

function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const octets = (s) => tlv(0x04, Buffer.from(String(s)));
const int = (n) => tlv(0x02, Buffer.from([n]));
const result = (tag, code) => tlv(tag, Buffer.concat([tlv(0x0a, Buffer.from([code])), octets(''), octets('')]));
const message = (id, op) => tlv(0x30, Buffer.concat([int(id), op]));

/** Read one TLV at `off`: { tag, start (of value), end }. */
function readTlv(buf, off) {
  const tag = buf[off];
  let l = buf[off + 1];
  let start = off + 2;
  if (l & 0x80) {
    const nb = l & 0x7f;
    l = 0;
    for (let i = 0; i < nb; i++) l = (l << 8) | buf[off + 2 + i];
    start += nb;
  }
  return { tag, start, end: start + l };
}

function fakeLdap({ key, cert, mode = 'ldaps', bindDelayMs = 0 } = {}) {
  const state = { connections: 0, userBinds: [], serviceBinds: 0, searches: 0 };
  const open = new Set();
  const accept = (s) => { state.connections += 1; open.add(s); s.on('close', () => open.delete(s)); };

  function serve(sock, upgrade) {
    let buf = Buffer.alloc(0);
    let paused = false;
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      while (!paused && buf.length >= 2) {
        let m;
        try { m = readTlv(buf, 0); } catch { return; }
        if (buf.length < m.end) return;
        const msg = buf.subarray(0, m.end);
        buf = buf.subarray(m.end);
        const id = readTlv(msg, m.start);
        const msgId = msg.subarray(id.start, id.end).reduce((a, b) => (a << 8) | b, 0);
        const op = readTlv(msg, id.end);
        const opTag = op.tag;
        if (opTag === 0x77 && upgrade) {
          // StartTLS: answer success, then switch this socket to TLS.
          sock.write(message(msgId, tlv(0x78, Buffer.concat([tlv(0x0a, Buffer.from([0])), octets(''), octets('')]))));
          paused = true;
          sock.removeListener('data', onData);
          const secure = new tls.TLSSocket(sock, { isServer: true, key, cert });
          secure.on('error', () => {});
          serve(secure, false);
          return;
        }
        if (opTag === 0x60) {
          const ver = readTlv(msg, op.start);
          const name = readTlv(msg, ver.end);
          const dn = msg.subarray(name.start, name.end).toString();
          const auth = readTlv(msg, name.end);
          const pw = msg.subarray(auth.start, auth.end).toString();
          if (dn === SERVICE_DN) {
            state.serviceBinds += 1;
            sock.write(message(msgId, result(0x61, pw === SERVICE_PW ? 0 : 49)));
          } else {
            state.userBinds.push({ dn, password: pw });
            setTimeout(() => {
              try { sock.write(message(msgId, result(0x61, dn === USER_DN && pw === USER_PW ? 0 : 49))); } catch { /* closed */ }
            }, bindDelayMs);
          }
        } else if (opTag === 0x63) {
          state.searches += 1;
          const base = readTlv(msg, op.start);
          const baseDn = msg.subarray(base.start, base.end).toString();
          if (baseDn.startsWith('ou=people')) {
            const attrs = tlv(0x30, Buffer.concat([
              tlv(0x30, Buffer.concat([octets('mail'), tlv(0x31, octets('pat@acme.test'))])),
              tlv(0x30, Buffer.concat([octets('displayName'), tlv(0x31, octets('Pat Example'))])),
            ]));
            sock.write(message(msgId, tlv(0x64, Buffer.concat([octets(USER_DN), attrs]))));
          }
          sock.write(message(msgId, result(0x65, 0)));
        } else if (opTag === 0x42) {
          sock.end();
        }
      }
    };
    sock.on('data', onData);
    sock.on('error', () => {});
  }

  const srv = mode === 'ldaps'
    ? tls.createServer({ key, cert }, (s) => { accept(s); serve(s, false); })
    : net.createServer((s) => { accept(s); serve(s, true); });
  srv.on('tlsClientError', () => {});
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(Object.assign(state, {
    port: srv.address().port,
    close: () => srv.close(),
    // Drop every open connection from the server side, as a directory or a middlebox would.
    drop: () => { for (const s of open) s.destroy(); },
  }))));
}

module.exports = { fakeLdap, SERVICE_DN, SERVICE_PW, USER_DN, USER_PW };
