'use strict';
/*
 * frontend/js/api.js: a password, 2FA or passkey change that the server refuses with 401. The request waited
 * for "a change still under way", which was itself: Change Password with a wrong current password stayed grey
 * for ever. The real functions are cut from the source and run with a stand-in fetch.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '../../frontend/js/api.js'), 'utf8');
const part = SRC.slice(SRC.indexOf('function storedToken()'), SRC.indexOf('\n}\n', SRC.indexOf('async function request(url')) + 3);

function client(answer) {
  const store = { token: 'old' }, calls = [], gone = [];
  const ctx = vm.createContext({
    Set, Promise, Error, console,
    API_BASE: '/api', remoteRoute: () => null, uiText: (k, d) => d,
    getAuthHeaders: () => ({ Authorization: `Bearer ${store.token}` }),
    requestError: (status, body) => Object.assign(new Error(body.error), { status }),
    keepSession: (r) => { if (r && r.token) store.token = r.token; return r; },
    localStorage: { getItem: (k) => store[k] ?? null, removeItem: (k) => { delete store[k]; } },
    window: { location: { hash: '', reload: () => gone.push('reload') } },
    fetch: async (url, o) => { calls.push(url); const [status, body] = await answer(url, o); return { status, ok: status < 400, statusText: String(status), json: async () => body }; },
  });
  vm.runInContext(part, ctx);
  return { store, calls, gone, change: (u) => vm.runInContext(`newSession(${JSON.stringify(u)}, { method: 'PUT' })`, ctx), get: (u) => vm.runInContext(`request(${JSON.stringify(u)})`, ctx) };
}
const within = (p) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(new Error('it never answered')), 1500).unref(); })]);

test('a wrong current password is an error with the server\'s words, and the person stays signed in', async () => {
  const c = client(async (url, o) => (o && o.method === 'PUT' ? [401, { error: 'Current password is incorrect' }] : [200, { id: 'me' }]));
  await assert.rejects(within(c.change('/auth/me')), /Current password is incorrect/);
  assert.equal(c.store.token, 'old'); assert.deepEqual(c.gone, []);
});

test('two refused changes at once do not wait for each other', async () => {
  const c = client(async (url, o) => (o && o.method === 'PUT' ? [401, { error: 'no' }] : [200, {}]));
  const r = await within(Promise.allSettled([c.change('/a'), c.change('/b')]));
  assert.deepEqual(r.map((x) => x.reason.message), ['no', 'no']);
});

test('a login that really ended still signs out', async () => {
  const c = client(async () => [401, { error: 'Invalid token' }]);
  await assert.rejects(within(c.change('/auth/me')), /Session expired/);
  assert.equal(c.store.token, undefined); assert.deepEqual(c.gone, ['reload']);
});

test('a request that left just before a change still waits for the new token and is sent again', async () => {
  let release; const held = new Promise((r) => { release = r; });
  const c = client(async (url, o) => {
    if (o && o.method === 'PUT') { await held; return [200, { token: 'new' }]; }
    return o.headers.Authorization === 'Bearer new' ? [200, { fine: true }] : [401, {}];
  });
  const change = c.change('/auth/me'), other = c.get('/devices');
  setTimeout(release, 50);
  assert.equal((await within(other)).fine, true); await change;
  assert.deepEqual(c.gone, []);
});
