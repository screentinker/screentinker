'use strict';

// Security: never return a device's WebSocket auth secret to API/dashboard
// clients. `device_token` is the credential the device proves with (validated
// via crypto.timingSafeEqual on the /device socket); leaking it to any
// workspace user enables device impersonation. Strip it from every device row
// before it leaves the server.
function stripDeviceSecrets(d) {
  if (!d || typeof d !== 'object') return d;
  delete d.device_token;
  // View-only share link: only its own admin route reveals it (routes/devices.js GET /:id/view).
  delete d.view_token_hash;
  delete d.view_token_enc;
  // 3.0 mirrors: the per-install fingerprint that owns a mirror row. It is half of what the
  // fingerprint reclaim path accepts as "this is that install", so it never leaves the server.
  delete d.mirror_fingerprint;
  // Embedded panels (routes/embedded.js): the claim secret answers /api/embedded/pair/status with
  // the panel's device_token until the panel first claims it. Only the panel holds it; no dashboard
  // screen reads it, and returning it to every member (viewers and read-scoped API tokens too)
  // handed out the same credential device_token is stripped above to protect.
  delete d.claim_secret;
  return d;
}

// List responses additionally drop `settings_pin`.
//
// The PIN unlocks the player's on-device settings menu (2x Back), i.e. physical control of
// the panel. The dashboard genuinely needs it — but only on ONE screen, the device detail
// page, which fetches a single device via GET /api/devices/:id. The collection endpoint was
// handing out the PIN for EVERY device in the workspace on every load, to every member,
// with no consumer for it. Same data, far wider blast radius, for nothing.
//
// So: detail keeps it (the feature is unchanged), the list does not. If a future list view
// needs the PIN, fetch the device rather than widening this.
function stripDeviceSecretsForList(d) {
  const row = stripDeviceSecrets(d);
  if (row && typeof row === 'object') {
    delete row.settings_pin;
    // Same reasoning as the PIN: the trigger secret has exactly one consumer, the device detail
    // page, and handing it out for every device in the workspace on every list load is the same
    // data with a far wider blast radius for nothing.
    delete row.trigger_secret;
    // And the local API secret, for the same reason a fourth time — this one authorises reload,
    // screen on/off, volume and brightness from the LAN, so it outranks the trigger secret.
    delete row.local_api_secret;
    /*
     * #313: same reasoning a third time. The enrolment key names a display and proves you may be
     * it — anything holding it can become that screen. Its only consumer is the device detail
     * page, which shows the operator the player URL to paste into vMix. Handing it out for every
     * display in the workspace, on every dashboard load, to every member, is the same data with a
     * far wider blast radius for nothing.
     */
    delete row.enrol_key;
    // GHSA-rvxj (B): and the clear-all token, which travels with the trigger secret. It is the
    // trigger that blanks every overlay on the screen, so it is a trigger credential in all but name.
    delete row.trigger_clear_all_token;
  }
  return row;
}

/*
 * ⚠️ NONE OF THESE REMOTE CREDENTIALS IS EVER READ OFF AN EXISTING DEVICE BY AN API TOKEN, even a
 * full-scope one, and this is a stronger rule than the one applied to settings_pin.
 *
 * Exactly what a token may get, and nothing more (GHSA-rvxj 2.3):
 *   - a FULL-scope token may SET trigger_secret, trigger_clear_all_token and the enrolment key's
 *     absence (POST /:id/trigger-secret, POST /:id/trigger-config, DELETE /:id/enrol-key), and is
 *     answered without the values (secret_set / clear_all_token_set);
 *   - a FULL-scope token that CREATES a web player (POST /api/devices/web-player, #827) gets that new
 *     display's enrol_key + player_url once, in the creation response — the integration brought the
 *     screen into being and has to hand the URL to it;
 *   - it may NOT re-fetch or roll the enrolment key of an existing display (POST /:id/enrol-key
 *     refuses req.viaToken), and no read path (detail, list, broadcast) carries any of these.
 *
 * The PIN unlocks a menu for someone already standing at the panel. These are remote credentials,
 * and each converts a read into a write that no scope on that token ever granted:
 *
 *   trigger_secret — makes an unauthenticated LAN datagram change what a screen displays, so a
 *     READ-scoped integration token would become "may put content on any of them".
 *   local_api_secret — Goal B part 3. Turns a LAN HTTP request into "reload this screen, blank it,
 *     change its volume". Withheld on the same reasoning as trigger_secret and more firmly: the
 *     trigger secret can only show what the workspace already assigned to that screen, while this
 *     one can stop the screen showing anything at all.
 *   enrol_key      — is strictly MORE than that. It does not push content to a screen; it lets the
 *     holder BE the screen: register as that display, receive its playlist and its commands, and
 *     report as it. It was withheld from the device LIST for blast radius (the reasoning that
 *     governs settings_pin) and that is where the first version stopped — the detail endpoint has
 *     no scope gate, so a read-scoped token could read it. Same class of escalation as the trigger
 *     secret, on a credential that outranks it.
 *   trigger_clear_all_token — GHSA-rvxj (B). The token that clears every overlay on the screen. On
 *     its own it cannot fire (trigger-resolve checks trigger_secret first), but it is the one trigger
 *     credential that was still handed out, so it goes with its neighbours rather than being the
 *     exception the next reader has to reason about.
 *
 * A dashboard session keeps all of them, because a human configuring a Crestron panel has to type
 * the secret somewhere, and the operator pasting a player URL into vMix has to be able to read it —
 * those screens are the only place either exists. The key is opt-in and only ever set on a display
 * somebody asked to make a web player, so this narrows an exposure rather than removing a feature.
 */
function stripSecretsForTokens(d, viaToken) {
  if (viaToken && d && typeof d === 'object') {
    delete d.trigger_secret;
    delete d.local_api_secret;
    delete d.enrol_key;
    delete d.trigger_clear_all_token;
  }
  return d;
}

/*
 * A READ-ONLY MEMBER GETS NONE OF THEM, the PIN included.
 *
 * Every write to a screen refuses workspace_viewer. Each of these four is a way to act on the screen
 * without going through one of those writes: the PIN at the panel, the trigger and local-API secrets
 * from the LAN, the enrolment key by becoming the display. Handing them to a member whose role is
 * "may look" gave back, through one read, everything the write checks withhold. Admins and editors
 * keep all four; the detail page is still the only place they exist.
 */
function stripSecretsForReadOnly(d, readOnly) {
  if (readOnly && d && typeof d === 'object') {
    delete d.settings_pin;
    delete d.trigger_secret;
    delete d.local_api_secret;
    delete d.enrol_key;
    // GHSA-rvxj (B): withheld with the trigger secret it belongs to.
    delete d.trigger_clear_all_token;
  }
  return d;
}

/** @deprecated the name predates the enrolment key; kept so no call site silently keeps the old,
 *  narrower behaviour. Both names do the same, complete thing. */
const stripTriggerSecretForTokens = stripSecretsForTokens;

/*
 * A devices row as a write route echoes it: the Device schema's shape, as GET /devices/:id gives
 * it (tags a list, the resolved capability set rather than the raw column), with the device token
 * removed and, for an API token, the secrets stripSecretsForTokens withholds. POST /devices/web-player
 * and POST /devices/config-copy sent the raw row, so tags and capabilities came back null.
 */
function deviceForResponse(row, viaToken) {
  if (!row) return row;
  const d = { ...row };
  d.capabilities = require('./player-capabilities').capabilitiesFor(row);
  d.tags = require('./content-tags').parseTags(row.tags);
  return stripSecretsForTokens(stripDeviceSecrets(d), viaToken);
}

module.exports = {
  stripDeviceSecrets, stripDeviceSecretsForList, stripSecretsForTokens, stripTriggerSecretForTokens,
  stripSecretsForReadOnly, deviceForResponse,
};
