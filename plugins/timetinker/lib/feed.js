'use strict';

/*
 * THE display filter. Everything a screen, a phone on the reveal page, or a public archive receives
 * passes through here, and nothing else in TimeTinker serialises an entry for a public audience.
 *
 * An entry is displayable only when ALL of these hold:
 *   1. its campaign is revealed, and the server clock is past both reveal_at and revealed_at
 *      (model.isRevealed: a stored "revealed" with a future reveal_at still shows nothing);
 *   2. it is approved and not hidden (moderation === 'approved');
 *   3. the author chose a public visibility (public_anonymous, public_attributed, event_display);
 *   4. the author ticked the explicit consent to public display.
 * Attribution (the handle) is shown only for public_attributed.
 *
 * Displayable is about THIS event's screens. Leaving the event in a portable file (the public
 * archive, and anything another plugin imports from it) is a second, stricter question: see
 * isPortable. Keep the two apart; event_display entries are displayable but never portable.
 */

const { isRevealed, PUBLIC_VISIBILITIES, PORTABLE_VISIBILITIES } = require('./model');

/* The SQL half of the filter, for queries (the JS half below re-checks every row). */
const DISPLAYABLE_SQL = "s.moderation = 'approved' AND s.consent_public = 1 AND s.visibility IN ('public_anonymous','public_attributed','event_display')";

function isDisplayable(sub, campaign, now) {
  if (!sub || !campaign) return false;
  if (sub.campaign_id !== campaign.id) return false;
  if (!isRevealed(campaign, now)) return false;
  if (sub.moderation !== 'approved') return false;
  if (Number(sub.consent_public) !== 1) return false;
  return PUBLIC_VISIBILITIES.includes(sub.visibility);
}

/*
 * May this entry leave the event in a portable public archive? Only when ALL of these hold:
 *   1. it is displayable (above);
 *   2. its visibility is public_anonymous or public_attributed (never event_display, never private);
 *   3. the author separately agreed to reuse ("keep it for future memories"), consent_reuse = 1.
 * Entries written before reuse consent existed have consent_reuse = 0: historical consent is never
 * broadened.
 */
function isPortable(sub, campaign, now) {
  if (!isDisplayable(sub, campaign, now)) return false;
  if (!PORTABLE_VISIBILITIES.includes(sub.visibility)) return false;
  return Number(sub.consent_reuse) === 1;
}

/* What a screen may know about one entry. No ids of people, no receipt, no participant link. */
function publicEntry(sub) {
  return {
    id: sub.id,
    question: sub.question_text || '',
    kind: sub.kind,
    text: sub.text,
    by: sub.visibility === 'public_attributed' && sub.display_name ? sub.display_name : '',
    at: sub.created_at,
  };
}

/*
 * Where a campaign is, as a screen should present it. A pure function of the stored row and the
 * server clock, so a screen never has to work it out from its own clock:
 *   draft | before (collecting, not open yet) | collecting | sealed | scheduled
 *   | opening (reveal time passed, the scheduler has not revealed yet) | revealed | archived
 */
function phaseOf(c, now) {
  if (c.status === 'archived') return isRevealed(c, now) ? 'archived' : 'sealed';
  if (isRevealed(c, now)) return 'revealed';
  if (c.status === 'revealed') return 'opening';            // stored early by hand or import: still sealed
  if ((c.status === 'sealed' || c.status === 'scheduled') && c.reveal_at != null && now >= c.reveal_at) return 'opening';
  // Still "collecting" in the database after its deadlines (the server was down; the scheduler's
  // next pass will catch up): tell screens what is true now, never "come and take part".
  if (c.status === 'collecting' && c.reveal_at != null && now >= c.reveal_at) return 'opening';
  if (c.status === 'collecting' && c.closes_at != null && now >= c.closes_at) return 'sealed';
  if (c.status === 'collecting' && c.opens_at != null && now < c.opens_at) return 'before';
  return c.status;
}

/* The campaign facts a screen or a phone may know at any time (sealed or not). Never settings. */
function publicCampaign(c, now = Date.now()) {
  const b = c.brandingObj || {};
  return {
    name: c.name,
    description: c.description,
    status: c.status === 'archived' ? 'revealed' : c.status,
    phase: phaseOf(c, now),
    timezone: c.timezone,
    opens_at: c.opens_at,
    closes_at: c.closes_at,
    reveal_at: c.reveal_at,
    expired: c.expires_at != null && now >= c.expires_at,
    demo: !!c.demo,
    branding: {
      theme: b.theme || 'classic', accent: b.accent || '#4f7cff', background: b.background || '#0b1220',
      text: b.text || '#f5f7ff', logo_text: b.logo_text || '',
    },
  };
}

module.exports = { DISPLAYABLE_SQL, isDisplayable, isPortable, publicEntry, publicCampaign, phaseOf };
