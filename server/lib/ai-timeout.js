'use strict';

/*
 * How long AI calls may take: one multiplier over every AI timeout (docs/ai-settings.md).
 *
 * A local model on a CPU can need several times what a cloud model needs, and the timeouts in
 * routes/ai.js (the planned generation budget, image generation, the Test button), model discovery,
 * the private AI chat call and speech-to-text were all sized for the fast case. Rather than a knob
 * per call, every one of them is multiplied by the same scale:
 *
 *   1. the workspace's own choice, Settings > AI "AI model speed" (ai_settings.timeout_scale),
 *      one of WORKSPACE_CHOICES (1x, 2x, 4x), set by a workspace admin;
 *   2. otherwise the instance default, env AI_TIMEOUT_SCALE (a number, clamped to MIN..MAX);
 *   3. otherwise 1.
 *
 * ⚠️ BELOW 1x ONLY THROUGH THE ENV VAR. A workspace admin can give their model more time, never
 * less than the defaults; an operator who knows every model here is fast may shorten them (0.5 min).
 *
 * ⚠️ SPEECH-TO-TEXT IS NEVER SCALED PAST ITS 10 MINUTES (lib/a11y/captions.js). Captions run in an
 * instance-wide slot (two at once for every tenant), so a 4x workspace holding one for 40 minutes
 * would block everyone else. The scale may only shorten it (an env value below 1).
 *
 * The scale changes our own timers only. Cancel-on-disconnect, the per-route rate limits and the
 * one-shot fallback all work exactly as they did; a proxy in front of the server (Cloudflare cuts a
 * request at 100 s) is not something a timer here can lengthen.
 */

const MIN = 0.5;
const MAX = 6;
const WORKSPACE_CHOICES = Object.freeze([1, 2, 4]);

/** Clamp to MIN..MAX; anything that is not a positive finite number is null. */
function clampScale(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(MAX, Math.max(MIN, n));
}

/** The instance default: env AI_TIMEOUT_SCALE, clamped, else 1. Read on every call so tests and a restart-free env change agree. */
function envScale() {
  return clampScale(process.env.AI_TIMEOUT_SCALE) || 1;
}

/** A value a workspace admin may store (a NUMBER, one of WORKSPACE_CHOICES), or null. No coercion: true, "2", [4] are not choices. */
function workspaceChoice(v) {
  return typeof v === 'number' && WORKSPACE_CHOICES.includes(v) ? v : null;
}

/** The workspace's stored choice (null when unset, or when there is no such column or row). */
function storedScale(workspaceId) {
  if (!workspaceId) return null;
  try {
    const { db } = require('../db/database');
    const r = db.prepare('SELECT timeout_scale FROM ai_settings WHERE workspace_id = ?').get(workspaceId);
    return r ? workspaceChoice(r.timeout_scale) : null;
  } catch { return null; }
}

/** The multiplier for this workspace: its own choice, else the instance default. Always MIN..MAX. */
function scaleFor(workspaceId) {
  return clampScale(storedScale(workspaceId)) || envScale();
}

/** `ms` scaled for this workspace (or by an explicit `scale`), as a whole number of milliseconds. */
function scaled(ms, workspaceId, scale) {
  const s = scale != null ? (clampScale(scale) || 1) : scaleFor(workspaceId);
  return Math.max(1, Math.round(Number(ms) * s));
}

/** Every numeric field of a budget object scaled by the same factor (the shape is kept). */
function scaleBudget(budget, workspaceId, scale) {
  const s = scale != null ? (clampScale(scale) || 1) : scaleFor(workspaceId);
  const out = {};
  for (const [k, v] of Object.entries(budget)) out[k] = typeof v === 'number' ? Math.max(1, Math.round(v * s)) : v;
  return out;
}

module.exports = { MIN, MAX, WORKSPACE_CHOICES, clampScale, envScale, workspaceChoice, storedScale, scaleFor, scaled, scaleBudget };
