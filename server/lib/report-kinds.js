'use strict';

/* The reports lib/report-runner.js can compute, each from a connection and plain arguments. */
const playReport = require('./play-report');
const audienceReport = require('./audience-report');

module.exports = {
  summary: (db, a) => playReport.summarise(playReport.hourlyRows(a, db), playReport.deviceZones(db)),
  audience: (db, { workspaceId, ...range }) => audienceReport.report(db, workspaceId, range),
};
