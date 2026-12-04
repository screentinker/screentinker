'use strict';

/*
 * What AI the slide editor can use in this workspace, as booleans only (#1072).
 *
 * The editor needs to know whether image generation exists before it offers a tool that depends on
 * it (the Lettering element). GET /api/ai/settings answers that too, but it also returns the
 * endpoint URLs, and GET /api/ai/hosted/status returns the org's balance and price list. Neither is
 * what a palette button should need. This answers yes or no and nothing else: no key, no URL, no
 * model name, no balance. Every workspace member may read it.
 *
 * There are TWO ways a workspace gets images:
 *   own    : the workspace's own image endpoint (Settings > AI): configured, allowed by the endpoint
 *            guard, and passing the organization's private-AI policy, the same three checks
 *            POST /api/ai/generate-layered makes before it runs;
 *   hosted : ScreenTinker credits (docs/ai-credits.md), offered when the server has a platform image
 *            provider and the organization has not restricted itself to private AI.
 *
 * ⚠️ LETTERING FOLLOWS `own` ONLY. Lettering artwork is made by Generate layers, and that route
 * refuses a workspace without its own image endpoint; hosted credits only pay for single background
 * images. Offering the Lettering tool on hosted credits alone would offer an element that can never
 * get its artwork, which is the exact defect #1072 reported.
 */

/**
 * Is the workspace's own image endpoint configured and allowed? `row` is its ai_settings row (or
 * undefined), `isAllowed(url)` the routes/ai.js endpoint guard for this workspace.
 */
function ownImageConfigured(row, isAllowed) {
  if (!row || !row.image_provider) return false;
  const base = typeof row.image_base_url === 'string' ? row.image_base_url.replace(/\/+$/, '') : '';
  if (!base) return false;
  return typeof isAllowed === 'function' ? !!isAllowed(base) : true;
}

/**
 * Is hosted (credit-based) image generation offered to this caller? The same gates as
 * GET /api/ai/hosted/status, which is what shows the picker: a provider is configured, there is an
 * organization, the caller can read the workspace, and the org does not allow private AI only.
 * A zero balance does not turn it off: the picker offers to buy credits, and the generate call
 * answers 402 with that offer.
 */
function hostedImageOffered({ enabled, organizationId, canRead, privateOnly }) {
  return !!(enabled && organizationId && canRead && !privateOnly);
}

/**
 * The editor-facing answer. `own` is ownImageConfigured(); `ownBlocked` is true when the private-AI
 * policy refuses that endpoint (privateAi.policyCheck answered). `lettering` is what the Lettering
 * tool reads.
 */
function imageCapabilities({ own, ownBlocked, hosted }) {
  const o = !!own && !ownBlocked;
  const h = !!hosted;
  return { image: o || h, image_own: o, image_hosted: h, lettering: o };
}

module.exports = { ownImageConfigured, hostedImageOffered, imageCapabilities };
