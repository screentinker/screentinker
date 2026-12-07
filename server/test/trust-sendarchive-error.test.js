'use strict';

process.env.DATA_DIR = require('path').join(require('os').tmpdir(), 'st-sendarchive-' + process.pid + '-' + Date.now());
process.env.JWT_SECRET = 'test-secret-sendarchive';
process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { sendArchive } = require('../routes/trust');

test('sendArchive answers 500 instead of crashing when the archive cannot be read', { timeout: 10000 }, async () => {
  const unreadable = fs.mkdtempSync(path.join(os.tmpdir(), 'st-sendarchive-dir-'));
  const uncaught = [];
  const onUncaught = (e) => uncaught.push(e);
  process.on('uncaughtException', onUncaught);
  const server = http.createServer((req, res) => {
    res.status = (c) => { res.statusCode = c; return res; };
    res.set = (k, v) => { res.setHeader(k, v); return res; };
    sendArchive(req, res, unreadable, { name: 'export.zip' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const status = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: server.address().port }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
        res.on('error', reject);
      }).on('error', () => resolve('socket-error'));
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(uncaught.map((e) => e.code), []);
    assert.equal(status, 500);
  } finally {
    process.off('uncaughtException', onUncaught);
    server.close();
    fs.rmdirSync(unreadable);
  }
});
