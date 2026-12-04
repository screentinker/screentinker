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
 * There are TWO ways a workspace gets images, and either one counts:
 *   own    : the workspace's own image endpoint (Settings > AI), the same test generate-design uses;
 *   hosted : ScreenTinker credits (docs/ai-credits.md), offered when the server has a platform image
 *            provider and the organization has not restricted itself to private AI.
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

/** The editor-facing answer. `image` is the one the Lettering button reads. */
function imageCapabilities({ own, hosted }) {
  const o = !!own;
  const h = !!hosted;
  return { image: o || h, image_own: o, image_hosted: h };
}

module.exports = { ownImageConfigured, hostedImageOffered, imageCapabilities };
