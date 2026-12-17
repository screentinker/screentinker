'use strict';

/*
 * Which reconnects are worth an INCIDENT, and which are just a screen's socket coming back.
 *
 * Every player reports a gap when it reconnects (device:connectivity-report, with offline_ms).
 * The classifier in incident-classify.js used to turn EVERY one into a red "Network problem", and
 * when the player had no internet probe (the web player never has one) the text blamed the site:
 * "Local network up but server unreachable (router/internet/upstream)". On prod, 2026-12-16, that
 * was ~1,350 "network problems" a day across ~140 screens, nearly all of them gaps of a few seconds
 * with 100% uptime, and many caused on OUR side: an nginx security update restarting nginx (100
 * screens in one second), a server restart (119), and small groups of screens on different
 * continents dropping in the same minute. A screen on 5 Gb fiber showed a dozen a day.
 *
 * The rules (pure, so every one is tested without a socket):
 *   - A reboot (cold_start) is always recorded: the app really restarted.
 *   - OUR side: the gap began while most of the fleet dropped at once, or the gap spans this
 *     server process starting. Recorded quietly as server maintenance, never charged to the site.
 *   - A BRIEF gap (under BRIEF_MS) is recorded quietly as a reconnect, not as an incident.
 *   - Brief gaps that REPEAT (UNSTABLE_COUNT within UNSTABLE_WINDOW_S) raise ONE "unstable
 *     connection" incident, so a site whose Wi-Fi keeps flapping is still surfaced.
 *   - A long gap, or one the player did not measure, is classified as before, with its length.
 *
 * "Quietly" means a device_events row of type 'reconnect': kept for diagnostics, left out of the
 * Recent incidents list, counted in a one-line summary under it.
 */

const { classifyConnectivity } = require('./incident-classify');

const BRIEF_MS = 60 * 1000;
const UNSTABLE_COUNT = 3;
const UNSTABLE_WINDOW_S = 15 * 60;
// Our own restart: reports whose gap began before this process was up, received in its first minutes.
const BOOT_WINDOW_MS = 5 * 60 * 1000;
// A fleet burst: this many disconnects within BURST_SPAN_MS of each other, and this share of the
// screens connected at the time. Small groups (a few screens on one site) never qualify.
const BURST_MIN = 15;
const BURST_SHARE = 0.15;
const BURST_SPAN_MS = 10 * 1000;

function fmtGap(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
}

/**
 * Who closed the connection, from what the player saw (web and Tizen players send these since the
 * reconnect-incidents change; older players send nothing and get no suffix):
 *   disconnect_reason  socket.io's reason ('transport close', 'ping timeout', ...)
 *   close_code         the WebSocket close code (1001 going away, 1006 cut with no close frame, ...)
 *   close_reason       the close frame's text, if any
 * Cloudflare restarting its WebSocket proxy sends 1001 "CloudFlare WebSocket proxy restarting"; that
 * was 2 of 8 drops in a probe held through Cloudflare for 11 h on 2026-12-17, while the same probe
 * straight to the origin dropped 0 times. Returns a short phrase, or '' when there is nothing to say.
 * The text comes from the device, so it is cleaned and capped here and escaped where it is shown.
 */
function closeCause(r) {
  const code = Number(r && r.close_code);
  const validCode = Number.isInteger(code) && code >= 1000 && code <= 4999;
  const text = typeof (r && r.close_reason) === 'string'
    ? r.close_reason.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80) : '';
  const why = typeof (r && r.disconnect_reason) === 'string' ? r.disconnect_reason : '';
  if (/cloudflare/i.test(text)) return `Cloudflare restarted its connection (${validCode ? code : 'no code'})`;
  if (validCode && code === 1006) return 'connection cut with no close message (1006)';
  if (validCode) return `closed with code ${code}` + (text ? ` "${text}"` : '');
  if (why === 'ping timeout') return 'no heartbeat from the server (ping timeout)';
  if (why === 'io server disconnect') return 'closed by the server';
  if (why === 'transport error') return 'connection error';
  return '';
}

/**
 * Remembers recent disconnects so a reconnect report can ask "did most of the fleet drop when I
 * did?". Bounded: only the last few minutes are kept.
 */
function createBurstTracker({ keepMs = 5 * 60 * 1000 } = {}) {
  const drops = [];          // [atMs, connectedAtThatMoment]
  const bursts = [];         // [startMs, endMs]
  function trim(now) {
    while (drops.length && drops[0][0] < now - keepMs) drops.shift();
    while (bursts.length && bursts[0][1] < now - keepMs) bursts.shift();
  }
  return {
    noteDisconnect(atMs, connectedCount) {
      trim(atMs);
      drops.push([atMs, Math.max(0, connectedCount || 0)]);
      const recent = drops.filter(([t]) => t >= atMs - BURST_SPAN_MS);
      const base = Math.max(...recent.map(([, c]) => c), connectedCount || 0);
      if (recent.length >= BURST_MIN && recent.length >= base * BURST_SHARE) {
        const start = recent[0][0];
        const last = bursts[bursts.length - 1];
        if (last && start <= last[1] + BURST_SPAN_MS) last[1] = atMs;
        else bursts.push([start, atMs]);
      }
    },
    /** Did a fleet-wide drop happen around this moment? */
    wasBurst(atMs) {
      return bursts.some(([s, e]) => atMs >= s - BURST_SPAN_MS && atMs <= e + BURST_SPAN_MS);
    },
  };
}

/**
 * Decide what a reconnect report becomes.
 *   report  the player's connectivity report ({ offline_ms, link_lost, internet_ok, cold_start, ... })
 *   ctx     { nowMs, bootMs, burst: tracker | null }
 * Returns { quiet, type, reason, detail }. quiet=true means a 'reconnect' row, not an incident.
 */
function decide(report, ctx = {}) {
  const r = report || {};
  const nowMs = ctx.nowMs || Date.now();
  const gap = Number.isFinite(Number(r.offline_ms)) && r.offline_ms !== null && r.offline_ms !== '' ? Math.max(0, Number(r.offline_ms)) : null;
  const base = classifyConnectivity(r);
  const cause = closeCause(r);
  const withCause = (detail) => (cause ? `${detail} · ${cause}` : detail);

  if (r.cold_start === true) return { quiet: false, ...base };

  if (gap !== null) {
    const startMs = nowMs - gap;
    const ours = (ctx.bootMs && startMs <= ctx.bootMs + 5000 && nowMs <= ctx.bootMs + BOOT_WINDOW_MS)
      || (ctx.burst && ctx.burst.wasBurst(startMs));
    if (ours) {
      return { quiet: true, type: 'reconnect', reason: 'server_maintenance',
        detail: withCause(`ScreenTinker server restart or maintenance, back in ${fmtGap(gap)}`) };
    }
    if (gap < BRIEF_MS) {
      return { quiet: true, type: 'reconnect', reason: 'brief_reconnect',
        detail: withCause(`Connection dropped for ${fmtGap(gap)} and came back` + (r.link_lost === true ? ' · Wi-Fi/Ethernet link blipped' : '')) };
    }
    return { quiet: false, ...base, detail: withCause(`${base.detail} · down ${fmtGap(gap)}`) };
  }
  // The player did not measure the gap (an old build): keep the old classification.
  return { quiet: false, ...base };
}

/**
 * After a brief reconnect is recorded: has this screen now dropped often enough to matter?
 *   briefTimesSec  timestamps (seconds) of this screen's brief reconnects in the window, newest included
 *   gapsMs         their gaps, same order
 *   alreadyFlagged true when an 'unstable' incident was raised in the window already
 * Returns the incident { type, reason, detail } or null.
 */
function unstable(briefTimesSec, gapsMs, alreadyFlagged) {
  if (alreadyFlagged || !briefTimesSec || briefTimesSec.length < UNSTABLE_COUNT) return null;
  const span = Math.max(...briefTimesSec) - Math.min(...briefTimesSec);
  const longest = Math.max(0, ...gapsMs.filter((g) => Number.isFinite(g)));
  const mins = Math.max(1, Math.round(span / 60));
  return { type: 'network', reason: 'unstable',
    detail: `Unstable connection: ${briefTimesSec.length} short drops in ${mins} min (longest ${fmtGap(longest)})` };
}

/** The gap a 'reconnect' row carries, read back from its detail (for the summary). */
function gapFromDetail(detail) {
  const m = /(?:for|in) (?:(\d+)m ?)?(?:(\d+)s)?/.exec(String(detail || ''));
  if (!m || (!m[1] && !m[2])) return null;
  return ((Number(m[1]) || 0) * 60 + (Number(m[2]) || 0)) * 1000;
}

module.exports = {
  BRIEF_MS, UNSTABLE_COUNT, UNSTABLE_WINDOW_S, BURST_MIN, BURST_SHARE,
  createBurstTracker, decide, unstable, fmtGap, gapFromDetail, closeCause,
};
