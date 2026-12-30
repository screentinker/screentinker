'use strict';

/*
 * The worker end of lib/report-runner.js. Its own connection, read-only, and only with the same SQLite
 * build as the main thread (see lib/freshness-worker.js for why a different one is refused).
 */
const { parentPort, workerData } = require('node:worker_threads');
const { Database, driverName } = require('../db/sqlite-driver');
const kinds = require('./report-kinds');

let db = null;
try {
  if (workerData.driverName && driverName !== workerData.driverName) {
    throw new Error(`sqlite driver mismatch (main thread ${workerData.driverName}, worker ${driverName})`);
  }
  db = new Database(workerData.dbPath, { readonly: true, fileMustExist: true });
  try { db.pragma('busy_timeout = 2000'); } catch (_) { /* driver without pragma(): default */ }
} catch (e) {
  parentPort.postMessage({ fatal: true, reason: (e && e.message) || 'could not open the database' });
}

parentPort.on('message', (msg) => {
  if (!msg || msg.id === undefined) return;
  if (!db) return parentPort.postMessage({ id: msg.id, error: 'database not open' });
  try { parentPort.postMessage({ id: msg.id, result: kinds[msg.kind](db, msg.args) }); }
  catch (e) { parentPort.postMessage({ id: msg.id, error: (e && e.message) || 'report failed' }); }
});
