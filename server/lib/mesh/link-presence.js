'use strict';

/*
 * Which child links have a live socket on THIS node right now (regression-p3-8).
 *
 * A telemetry-only child is judged by when it last reported (mirror-store freshnessOf, 10 minutes).
 * That is right between reports, and wrong once the hub has watched the child's socket close: after
 * a child unenrolled, the NOC drew the link 'connected' and the node 'live' for up to 10 minutes
 * although the hub had logged the disconnect.
 *
 * ⚠️ ONLY WHAT THIS PROCESS SAW. An edge is marked gone only when a socket for it closed here and no
 * other socket for it is open. An edge never seen here (a fresh boot before the child redials, a
 * replica on the dial-in namespace) keeps the plain freshness rule: no presence is not evidence of
 * absence. A report that arrives after the drop (last_sync_at later than it) also clears the mark.
 */

const open = new Map();   // edge id -> number of live sockets
const gone = new Map();   // edge id -> unix seconds when its last socket closed

function socketUp(edgeId) {
  if (!edgeId) return;
  open.set(edgeId, (open.get(edgeId) || 0) + 1);
  gone.delete(edgeId);
}

function socketDown(edgeId, nowSec = Math.floor(Date.now() / 1000)) {
  if (!edgeId) return;
  const n = (open.get(edgeId) || 0) - 1;
  if (n > 0) { open.set(edgeId, n); return; }
  open.delete(edgeId);
  gone.set(edgeId, nowSec);
}

/** True when this node saw the edge's last socket close and has heard nothing from it since. */
function seenGone(edge) {
  if (!edge || !edge.id || !gone.has(edge.id)) return false;
  const at = gone.get(edge.id);
  return !(edge.last_sync_at && edge.last_sync_at > at);
}

/**
 * True while at least one socket for the edge is open on this node (verify-1). Pairing asks this to
 * tell a genuine clone (the same identity on a second, LIVE link) from a child re-linking after its
 * old link went away.
 */
function isOpen(edgeId) {
  return !!edgeId && (open.get(edgeId) || 0) > 0;
}

function _reset() { open.clear(); gone.clear(); }

module.exports = { socketUp, socketDown, seenGone, isOpen, _reset };
