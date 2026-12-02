'use strict';

/*
 * #1007 LAN fence (lib/lan-fence.js), the decision itself: which address a request comes from, when
 * a proxy is believed, and whether that address is inside the fence. The routes that call it are
 * covered against a real server in lan-fence-e2e.test.js.
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config');
const fence = require('../lib/lan-fence');

const saved = { selfHosted: config.selfHosted, lanFence: config.lanFence, lanFenceScopes: config.lanFenceScopes, viewTrustedProxies: config.viewTrustedProxies };
afterEach(() => { Object.assign(config, saved); fence._reset(); });

const req = (peer, headers = {}) => ({ socket: { remoteAddress: peer }, headers });
function instance(list, scopes = '', proxies = []) {
  config.selfHosted = true; config.lanFence = list; config.lanFenceScopes = scopes; config.viewTrustedProxies = proxies;
  fence._reset();
}
const verdict = (r, scope = 'screens') => fence.check({ client: fence.clientOf(r), scope, workspaceId: null });

test('entries: CIDRs, bare addresses and the shorthands; junk and "everyone" refused', () => {
  assert.equal(fence.parseEntry('192.168.1.0/24'), '192.168.1.0/24');
  assert.equal(fence.parseEntry('10.0.0.5'), '10.0.0.5/32');
  assert.equal(fence.parseEntry(' FD00::/8 '), 'fd00::/8');
  assert.equal(fence.parseEntry('Private'), 'private');
  assert.equal(fence.parseEntry('lan'), 'lan');
  assert.equal(fence.parseEntry('loopback'), 'loopback');
  for (const bad of ['0.0.0.0/0', '::/0', 'example.com', '10.0.0.0/33', 'fe80::1%eth0', '<script>', '']) assert.equal(fence.parseEntry(bad), null, bad);
  const r = fence.normaliseEntries('10.0.0.0/8, private\nnope');
  assert.deepEqual(r.invalid, ['nope']);
  assert.deepEqual(fence.normaliseEntries(['10.0.0.0/8', '10.0.0.0/8', 'private']).cidrs, ['10.0.0.0/8', 'private']);
  assert.match(fence.normaliseEntries(Array.from({ length: 40 }, (_, i) => `10.0.${i}.0/24`)).error, /At most/);
  assert.match(fence.normaliseEntries([{ x: 1 }]).error, /Not a valid network/);
});

test('scopes: known names only, default screens/automation/staff', () => {
  assert.deepEqual(fence.normaliseScopes(undefined).scopes, ['screens', 'automation', 'staff']);
  assert.deepEqual(fence.normaliseScopes(['visitors', 'screens', 'screens']).scopes, ['screens', 'visitors']);
  assert.deepEqual(fence.normaliseScopes([]).scopes, []);
  assert.match(fence.normaliseScopes(['everything']).error, /Unknown scope/);
});

test('matching: IPv4, IPv6 ULA and link-local, IPv4-mapped IPv6, zone ids', () => {
  const p = ['private'];
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.1.5', '169.254.10.1', 'fd12:3456::1', 'fc00::1', 'fe80::1', 'fe80::1%eth0', '::ffff:192.168.1.5', '::FFFF:10.0.0.1', '0:0:0:0:0:ffff:c0a8:0105']) {
    assert.equal(fence.ipAllowed(ip, p), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '127.0.0.1', '::1', '::ffff:127.0.0.1', '2001:db8::1', '::ffff:8.8.8.8', '100.64.0.1', '', 'garbage', undefined]) {
    assert.equal(fence.ipAllowed(ip, p), false, String(ip));
  }
  assert.equal(fence.ipAllowed('::ffff:127.0.0.1', ['loopback']), true, 'mapped loopback matches loopback');
  assert.equal(fence.ipAllowed('192.168.2.9', ['192.168.1.0/24']), false);
  assert.equal(fence.ipAllowed('2001:db8:0:1::5', ['2001:db8::/48']), true);
  assert.equal(fence.ipAllowed('10.0.0.1', []), false, 'an empty fence lets nothing in');
});

test('default off: no instance fence, no workspace -> nothing is refused, whatever the request says', () => {
  config.lanFence = ''; fence._reset();
  assert.equal(verdict(req('8.8.8.8', { 'x-forwarded-for': '1.2.3.4', 'cf-connecting-ip': '9.9.9.9' })), null);
  assert.equal(fence.refuseAddress('8.8.8.8', { scope: 'screens' }), false);
});

test('instance fence: allowed and denied subnets, per scope', () => {
  instance('192.168.1.0/24');
  assert.equal(verdict(req('192.168.1.40')), null);
  assert.equal(verdict(req('::ffff:192.168.1.40')), null, 'IPv4-mapped peer on a dual-stack socket');
  assert.equal(verdict(req('192.168.2.40')), 'instance');
  assert.equal(verdict(req('8.8.8.8')), 'instance');
  assert.equal(verdict(req('8.8.8.8'), 'visitors'), null, 'visitors are not in the default scopes');
  instance('192.168.1.0/24', 'visitors');
  assert.equal(verdict(req('8.8.8.8'), 'visitors'), 'instance');
  assert.equal(verdict(req('8.8.8.8'), 'screens'), null);
});

test('⚠️ the instance fence never applies on a hosted server', () => {
  instance('192.168.1.0/24');
  config.selfHosted = false; fence._reset();
  assert.equal(fence.instanceFence(), null);
  assert.equal(verdict(req('8.8.8.8')), null);
});

test('⚠️ an instance fence with no valid network refuses everything in scope (fail closed)', () => {
  instance('not-a-network');
  assert.equal(verdict(req('192.168.1.1')), 'instance');
});

test('⚠️ spoofed X-Forwarded-For from an untrusted peer: never believed, and refused', () => {
  instance('192.168.0.0/16');
  // An internet client claiming to be on the LAN.
  assert.equal(verdict(req('8.8.8.8', { 'x-forwarded-for': '192.168.1.5' })), 'instance');
  // A LAN peer forwarding for someone else (an untrusted reverse proxy): refused, even though the peer is inside.
  assert.equal(verdict(req('192.168.1.10', { 'x-forwarded-for': '8.8.8.8' })), 'instance');
  assert.equal(verdict(req('192.168.1.10', { 'x-forwarded-for': '192.168.1.5' })), 'instance', 'any relayed request through an untrusted hop');
});

test('⚠️ other proxy headers from an untrusted peer mean "relayed": CF-Connecting-IP, Forwarded, X-Real-IP, Via', () => {
  instance('192.168.0.0/16, loopback');
  for (const h of ['cf-connecting-ip', 'forwarded', 'x-real-ip', 'via', 'true-client-ip', 'cf-ray', 'x-forwarded-proto']) {
    assert.equal(verdict(req('192.168.1.10', { [h]: '192.168.1.5' })), 'instance', h);
  }
  // cloudflared / a tunnel on this box connects from loopback and adds its headers.
  assert.equal(verdict(req('127.0.0.1', { 'cf-connecting-ip': '8.8.8.8', 'x-forwarded-for': '8.8.8.8' })), 'instance');
  assert.equal(verdict(req('127.0.0.1')), null, 'a plain loopback call is fine when loopback is listed');
});

test('trusted proxy chain: XFF walked only through VIEW_TRUSTED_PROXIES; the first untrusted hop is the client', () => {
  instance('192.168.0.0/16', '', ['10.9.0.0/16']);
  assert.equal(verdict(req('10.9.0.2', { 'x-forwarded-for': '192.168.1.5' })), null, 'trusted proxy, LAN client');
  assert.equal(verdict(req('10.9.0.2', { 'x-forwarded-for': '8.8.8.8' })), 'instance', 'trusted proxy, internet client');
  // The client invents a LAN hop in front of its real address: the trusted proxy appended the real one.
  assert.equal(verdict(req('10.9.0.2', { 'x-forwarded-for': '192.168.1.5, 8.8.8.8' })), 'instance');
  // Two trusted hops (CF edge -> nginx), LAN client.
  instance('192.168.0.0/16', '', ['10.9.0.0/16', '173.245.48.0/20']);
  assert.equal(verdict(req('10.9.0.2', { 'x-forwarded-for': '192.168.1.5, 173.245.48.7' })), null);
  // The resolved client is an untrusted proxy relaying someone else: refused even though it is inside.
  assert.equal(verdict(req('10.9.0.2', { 'x-forwarded-for': '8.8.8.8, 192.168.1.20' })), 'instance');
  // A trusted proxy that adds CF-Connecting-IP is fine: the header is never read.
  assert.equal(verdict(req('10.9.0.2', { 'x-forwarded-for': '192.168.1.5', 'cf-connecting-ip': '8.8.8.8' })), null);
});

test('⚠️ a trusted proxy that does not say whom it forwards for is not a sender', () => {
  // nginx on the LAN, listed as trusted, forwarding without X-Forwarded-For: its own LAN address
  // would otherwise let every internet client through.
  instance('private', '', ['192.168.1.10']);
  assert.equal(verdict(req('192.168.1.10')), 'instance');
  assert.equal(verdict(req('192.168.1.10', { 'x-real-ip': '8.8.8.8' })), 'instance');
  assert.equal(verdict(req('192.168.1.10', { 'x-forwarded-for': '192.168.1.5' })), null);
  // The leftmost, caller-written entry lands in a trusted range: it names no real sender either.
  instance('private', '', ['192.168.1.0/24']);
  assert.equal(verdict(req('192.168.1.10', { 'x-forwarded-for': '192.168.1.99' })), 'instance');
});

test('⚠️ a trusted proxy passing the caller\'s own X-Forwarded-For through: X-Real-IP gives it away', () => {
  instance('private', '', ['192.168.1.10', '173.245.48.0/20']);
  // nginx with only `proxy_set_header X-Real-IP $remote_addr`: the attacker's XFF arrives untouched.
  assert.equal(verdict(req('192.168.1.10', { 'x-forwarded-for': '192.168.1.5', 'x-real-ip': '8.8.8.8' })), 'instance');
  // A well-behaved nginx: X-Real-IP is the client it saw.
  assert.equal(verdict(req('192.168.1.10', { 'x-forwarded-for': '192.168.1.5', 'x-real-ip': '192.168.1.5' })), null);
  // CF -> nginx: X-Real-IP is the CF edge, which is a hop in the chain.
  assert.equal(verdict(req('192.168.1.10', { 'x-forwarded-for': '192.168.1.5, 173.245.48.7', 'x-real-ip': '173.245.48.7' })), null);
});

test('refusal log key: IPv6 senders count by /64', () => {
  assert.equal(fence.senderKey('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(fence.senderKey('2001:db8:1:2:bbbb:cccc:dddd:eeee'), '2001:db8:1:2::/64');
  assert.equal(fence.senderKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(fence.senderKey('192.168.1.5'), '192.168.1.5');
});

test('IPv6 through the chain, and an IPv6 peer', () => {
  instance('fd00::/8', '', ['::1']);
  assert.equal(verdict(req('::1', { 'x-forwarded-for': 'fd00::42' })), null);
  assert.equal(verdict(req('::1', { 'x-forwarded-for': '2001:db8::1' })), 'instance');
  assert.equal(verdict(req('fd00::42')), null);
  assert.equal(verdict(req('2001:db8::1')), 'instance');
});

test('VIEW_TRUSTED_PROXIES=cloudflare expands to the published edge ranges', () => {
  const saveEnv = process.env.VIEW_TRUSTED_PROXIES;
  try {
    process.env.VIEW_TRUSTED_PROXIES = 'cloudflare, 127.0.0.1';
    delete require.cache[require.resolve('../config')];
    const fresh = require('../config');
    assert.ok(fresh.viewTrustedProxies.includes('173.245.48.0/20'));
    assert.ok(fresh.viewTrustedProxies.includes('2400:cb00::/32'));
    assert.ok(fresh.viewTrustedProxies.includes('127.0.0.1'));
    assert.ok(!fresh.viewTrustedProxies.includes('cloudflare'));
  } finally {
    if (saveEnv === undefined) delete process.env.VIEW_TRUSTED_PROXIES; else process.env.VIEW_TRUSTED_PROXIES = saveEnv;
    delete require.cache[require.resolve('../config')];
    require.cache[require.resolve('../config')] = { id: require.resolve('../config'), filename: require.resolve('../config'), loaded: true, exports: config };
  }
});

test('stored workspace value: off when empty, fail closed when unreadable', () => {
  assert.equal(fence.parseStored(null), null);
  assert.equal(fence.parseStored('[]').enabled, true, 'an array is not a fence this code wrote: fail closed');
  assert.deepEqual(fence.parseStored('not json'), { enabled: true, cidrs: [], scopes: ['screens', 'automation', 'staff', 'visitors'] });
  const v = fence.parseStored(JSON.stringify({ enabled: true, cidrs: ['10.0.0.0/8', 'bogus'], scopes: ['screens', 'nope'] }));
  assert.equal(v.enabled, true);
  assert.deepEqual(v.cidrs, [], 'one bad entry makes the list invalid: nothing is let in');
  assert.deepEqual(fence.parseStored(JSON.stringify({ enabled: false, cidrs: ['10.0.0.0/8'], scopes: ['staff'] })), { enabled: false, cidrs: ['10.0.0.0/8'], scopes: ['staff'] });
});

test('UDP door: the datagram source only', () => {
  instance('192.168.0.0/16');
  assert.equal(fence.refuseAddress('192.168.4.4', { scope: 'screens' }), false);
  assert.equal(fence.refuseAddress('8.8.8.8', { scope: 'screens' }), true);
});

test('refuse(): 403, a clear code, nothing about the networks', () => {
  instance('192.168.0.0/16');
  const out = {};
  const res = { status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; }, type() { return this; }, send(t) { out.text = t; return this; } };
  assert.equal(fence.refuse(req('8.8.8.8'), res, { scope: 'screens' }), true);
  assert.equal(out.status, 403);
  assert.equal(out.body.code, 'network_not_allowed');
  assert.doesNotMatch(JSON.stringify(out.body), /192\.168|8\.8\.8\.8/);
  assert.equal(fence.refuse(req('8.8.8.8'), res, { scope: 'screens', text: true }), true);
  assert.equal(out.text, 'network_not_allowed\n');
  assert.equal(fence.refuse(req('192.168.0.9'), res, { scope: 'screens' }), false);
  assert.throws(() => fence.refuse(req('1.1.1.1'), res, { scope: 'nope' }), /unknown scope/);
});
