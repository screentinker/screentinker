/* ScreenTinker, Tizen campaigns (3.0).
 *
 * A campaign is a playlist whose items can be WHOLE LAYOUTS (server/lib/campaign.js,
 * docs/layouts-and-campaigns.md part 3): layout A with its zones for 30 s, then a full-screen video,
 * then layout B, loop. The server sends a top-level `campaign` only to a player that declares
 * `layout.campaign` (capabilities.js), never with a wall or a synced group; `assignments` stays the
 * plain fallback, so the media cache, the offline replay and a build without this file keep working
 * on ordinary items.
 *
 * Mirrors the two reference players: the web player (campaignItemsOf / campaignStepAllowed /
 * runCampaignStep / adoptCampaign in server/player/index.html) and Android (Campaign.kt,
 * CampaignPlayer.kt). Two parts:
 *   StCampaign      the PURE part: parse, signatures, step selection, the items to cache.
 *   CampaignPlayer  drives the stage with it. A layout step is drawn by the EXISTING ZoneRenderer
 *                   (each zone loops its own items, exactly as a zone of a layout does); a full-screen
 *                   step plays its item through the EXISTING PlaylistPlayer (playStep), so a portrait
 *                   clip still goes through AVPlay, and only ever one AVPlay session: zones never use
 *                   AVPlay, and the player closes its session (clearStage -> avStop) before the zones
 *                   take the stage.
 *
 * Steps switch with a hard cut (no fade): the zone renderer and the player share the one #stage, and
 * a cut is what every other mode switch on this player does.
 *
 * ⚠️ ES5 ONLY. Tizen 4.0 engines run this file: no const/let, arrow functions, template strings or
 * classes (server/test/tizen-campaign.test.js parses it as ECMAScript 5).
 */
(function (root) {
  'use strict';

  var MIN_SEC = 1;
  var MAX_SEC = 43200;           // 12 h, the clamp Android applies
  var DEFAULT_SEC = 10;
  var IDLE_RETRY_MS = 30000;     // nothing allowed now: look again this often
  var VIDEO_SAFETY_MIN_MS = 300000;

  function isArr(a) { return Object.prototype.toString.call(a) === '[object Array]'; }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  /* A step's or item's duration in ms: max(1, duration_sec || 10), at most 12 h. */
  function durationMs(sec) {
    var n = Number(sec) || DEFAULT_SEC;
    if (n < MIN_SEC) n = MIN_SEC;
    if (n > MAX_SEC) n = MAX_SEC;
    return Math.round(n * 1000);
  }

  /* A clip that ENDS: the step lasts until it does (YouTube and live HLS keep their duration). */
  function isVideo(item) {
    var m = item && typeof item.mime_type === 'string' ? item.mime_type : '';
    return m.indexOf('video/') === 0 && m !== 'video/youtube' && m !== 'video/hls';
  }

  /*
   * What decides "this is the same campaign" across refreshes. Volatile per-payload fields (signed
   * file URLs, data-source bags) are left out, or every refresh would restart it.
   */
  function signature(rawSteps) {
    try {
      return JSON.stringify(rawSteps, function (k, v) { return (k === 'file_url' || k === '_ds') ? undefined : v; });
    } catch (e) { return String(Math.random()); }
  }

  /*
   * #1094: what the stage shows for a layout step, as text. A next step with the same signature (the
   * same layout with the same zones and items, e.g. a one-step campaign) keeps the stage, so each zone
   * carries on through its own loop. Same inputs as campaignLayoutSig in the web player.
   */
  function layoutSig(raw) {
    try { return JSON.stringify([raw.layout.id, raw.layout.variant || null, raw.layout.zones, raw.zones || {}]); }
    catch (e) { return null; }
  }

  /*
   * The campaign in a playlist payload, or null when there is none (or nothing playable in it).
   * Tolerant by design: a malformed step is skipped, never fatal, because the fallback in
   * `assignments` is always there to play instead. Never with a wall or a synced group (the server
   * does not send one there either; they run one shared clock).
   */
  function parse(payload) {
    if (!payload || typeof payload !== 'object' || payload.wall_config || payload.group_sync) return null;
    var c = payload.campaign;
    if (!c || typeof c !== 'object' || !isArr(c.steps) || !c.steps.length) return null;
    var steps = [], i, s;
    for (i = 0; i < c.steps.length; i++) {
      s = c.steps[i];
      if (!s || typeof s !== 'object') continue;
      if (s.type === 'layout') {
        var layout = s.layout;
        if (!layout || typeof layout !== 'object' || !isArr(layout.zones) || !layout.zones.length) continue;
        var zoneItems = {}, assignments = [], any = false, z, zid, list, j, k, copy;
        var zi = (s.zones && typeof s.zones === 'object') ? s.zones : {};
        // Flattened in the layout's zone order, each item carrying its zone (what ZoneRenderer takes).
        // Copies, so the payload's items are never written to.
        for (z = 0; z < layout.zones.length; z++) {
          zid = layout.zones[z] && layout.zones[z].id;
          if (zid == null || !own(zi, zid) || !isArr(zi[zid]) || !zi[zid].length) continue;
          list = zi[zid];
          zoneItems[zid] = list;
          for (j = 0; j < list.length; j++) {
            if (!list[j] || typeof list[j] !== 'object') continue;
            copy = {};
            for (k in list[j]) if (own(list[j], k)) copy[k] = list[j][k];
            copy.zone_id = zid;
            assignments.push(copy);
            any = true;
          }
        }
        steps.push({
          type: 'layout',
          gate: s,                                   // its own dayparts / play window / play_when (+ _ds)
          layout: layout,
          layoutId: s.layout_id || layout.id || null,
          name: layout.name || null,
          zoneItems: zoneItems,
          assignments: assignments,
          empty: !!s.empty || !any,
          durationMs: durationMs(s.duration_sec),
          sig: layoutSig(s)
        });
      } else if (s.type === 'item') {
        if (!s.item || typeof s.item !== 'object') continue;
        steps.push({ type: 'item', gate: s.item, item: s.item, durationMs: durationMs(s.item.duration_sec), sig: null });
      }
    }
    if (!steps.length) return null;
    return { steps: steps, sig: signature(c.steps) };
  }

  /* Every item a campaign can show, for the media cache and the slide cache (offline play). */
  function itemsOf(c) {
    var out = [], steps = (c && c.steps) || [], i, k, j, list, s;
    for (i = 0; i < steps.length; i++) {
      s = steps[i];
      if (!s) continue;
      if (s.type === 'item' && s.item) out.push(s.item);
      if (s.type === 'layout' && s.zones && typeof s.zones === 'object') {
        // A raw payload step (zones: { zoneId: items[] }) or a parsed one (zoneItems).
        for (k in s.zones) {
          if (!own(s.zones, k) || !isArr(s.zones[k])) continue;
          list = s.zones[k];
          for (j = 0; j < list.length; j++) if (list[j]) out.push(list[j]);
        }
      } else if (s.type === 'layout' && s.zoneItems) {
        for (k in s.zoneItems) {
          if (!own(s.zoneItems, k)) continue;
          list = s.zoneItems[k];
          for (j = 0; j < list.length; j++) if (list[j]) out.push(list[j]);
        }
      }
    }
    return out;
  }
  /* The items of the campaign in a raw payload (none when it carries no playable campaign). */
  function payloadItems(payload) {
    if (!payload || typeof payload !== 'object' || payload.wall_config || payload.group_sync) return [];
    var c = payload.campaign;
    return c && isArr(c.steps) ? itemsOf(c) : [];
  }

  /* May this step play now? `allows(gate)` is the schedule evaluator; one that throws fails OPEN. */
  function stepAllowed(step, allows) {
    if (!step) return false;
    if (step.type === 'layout' && step.empty) return false;
    if (step.type === 'item' && !step.item) return false;
    try { return allows ? allows(step.gate) !== false : true; } catch (e) { return true; }
  }

  /* The first step from `from` (wrapping) that may play now, or -1 when none may. */
  function nextAllowed(steps, from, allows) {
    var n = steps ? steps.length : 0, i, idx, start;
    if (!n) return -1;
    start = ((Number(from) || 0) % n + n) % n;
    for (i = 0; i < n; i++) {
      idx = (start + i) % n;
      if (stepAllowed(steps[idx], allows)) return idx;
    }
    return -1;
  }

  /*
   * The driver. opts:
   *   player       PlaylistPlayer (full-screen steps and the idle screen)
   *   zones        ZoneRenderer (layout steps)
   *   getDeviceId  () -> id
   *   emit         (payload) -> sends a device:play-event live (zone plays and layout_start); app.js
   *                drops it while offline, as the web player does
   *   allows       optional (gate) -> bool; default ScheduleEval with setTimezone's zone
   */
  function CampaignPlayer(opts) {
    opts = opts || {};
    this.player = opts.player;
    this.zones = opts.zones;
    this.getDeviceId = opts.getDeviceId || function () { return ''; };
    this.emit = opts.emit || null;
    this._allows = opts.allows || null;
    this.timezone = null;
    this.campaign = null;
    this.idx = -1;
    this.timer = null;
    this.gen = 0;
    this.shownSig = null;   // #1094: the layout step on the stage (null: an item step, idle, or nothing yet)
    this.idle = false;      // the idle screen is up (no step allowed at the last look)
    this.openLayout = null; // the layout row open now ({ layoutId }), ended by layout_end
  }

  CampaignPlayer.prototype.setTimezone = function (tz) { this.timezone = tz || null; };
  CampaignPlayer.prototype.active = function () { return !!this.campaign; };
  CampaignPlayer.prototype.currentIndex = function () { return this.idx; };

  CampaignPlayer.prototype.allows = function (gate) {
    if (this._allows) return this._allows(gate);
    var SE = root.ScheduleEval || (typeof ScheduleEval !== 'undefined' ? ScheduleEval : null);
    try { return SE ? SE.itemShouldPlay(gate, Date.now(), this.timezone) : true; } catch (e) { return true; }
  };

  /*
   * Adopt a parsed campaign (StCampaign.parse). The same campaign again is a no-op, so a refresh or the
   * heartbeat re-register never restarts it; a changed one starts again at its first step.
   * Returns true when it (re)started.
   */
  CampaignPlayer.prototype.adopt = function (c) {
    if (!c || !isArr(c.steps) || !c.steps.length) return false;
    if (this.campaign && this.campaign.sig === c.sig) return false;
    this.stop();
    this.campaign = c;
    try { console.log('[campaign] playing ' + c.steps.length + ' step(s)'); } catch (e) {}
    this.run(0);
    return true;
  };

  /* Stop driving. The stage is left as it is: whoever takes it next clears it. */
  CampaignPlayer.prototype.stop = function () {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.gen++;
    if (this.campaign) {
      if (this.zones) {
        this.zones.onItemShow = null;
        // The zones still on the stage end their plays now, while they are still the campaign's.
        if (this.zones.campaignLog) this._endZonePlays();
        this.zones.campaignLog = null;
      }
      if (this.player && this.player.endStep) this.player.endStep();
    }
    this.endLayout();
    this.campaign = null;
    this.idx = -1;
    this.idle = false;
    this.shownSig = null;
  };

  CampaignPlayer.prototype._send = function (payload) {
    if (typeof this.emit !== 'function') return;
    try { this.emit(payload); } catch (e) { /* proof of play is best effort */ }
  };

  /*
   * Proof of play (QA pass 7 devices-p7-2, the web player's campaignLogLayout / campaignEndLayout):
   * a layout_start row per layout step (the server names it after the layout), ENDED by layout_end
   * when the step leaves the screen: the next step, the idle screen, or stop(). A step that keeps
   * the stage (#1094) still ends its row and opens the next one.
   */
  CampaignPlayer.prototype.endLayout = function () {
    var open = this.openLayout;
    this.openLayout = null;
    if (!open || !open.layoutId) return;
    this._send({ device_id: this.getDeviceId(), event: 'layout_end', layout_id: open.layoutId });
  };
  CampaignPlayer.prototype.logLayout = function (s) {
    this.endLayout();
    if (!s || (s.gate && s.gate.log_play === 0)) return;
    this._send({
      device_id: this.getDeviceId(), event: 'layout_start', layout_id: s.layoutId,
      content_name: s.name, duration_sec: (s.gate && s.gate.duration_sec) || null
    });
    if (s.layoutId) this.openLayout = { layoutId: s.layoutId };
  };

  /*
   * Zone plays go through the zone renderer's own rules (ZoneRenderer._zoneLogShow): the zone's
   * previous item ends when the next shows, a one-item zone logs one closed row per loop, and every
   * open zone play ends at clear(). campaignLog only routes them here and adds layout_id. Before,
   * a start-only logger ran instead, so no campaign zone row ever closed (QA pass 7 devices-p7-2).
   */
  CampaignPlayer.prototype._zoneLog = function (layoutId) {
    var self = this;
    return { layoutId: layoutId || null, emit: function (payload) { self._send(payload); } };
  };
  CampaignPlayer.prototype._endZonePlays = function () {
    var z = this.zones, list = (z && z.zones) || [];
    for (var i = 0; i < list.length; i++) { try { z._zoneEndPlay(list[i]); } catch (e) { /* best effort */ } }
  };

  CampaignPlayer.prototype.run = function (from) {
    var c = this.campaign;
    if (!c) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    var self = this;
    var gen = ++this.gen;
    var idx = nextAllowed(c.steps, from, function (g) { return self.allows(g); });
    if (idx === -1) {
      // Nothing allowed now (dayparts, play windows, conditions): the idle screen (the screen's
      // default image, else "nothing scheduled"), and look again shortly. Painted once, not again at
      // every re-check, so a default image does not blink every 30 s.
      if (!this.idle) {
        this.idle = true;
        this.shownSig = null;
        this.zones.onItemShow = null;
        this.zones.clear();              // ends the zone plays (still routed to the campaign)
        this.zones.campaignLog = null;
        this.endLayout();
        this.player.endStep();
        this.player.stop();
        this.player.paintNothingScheduled();
      }
      this.idx = -1;
      this.timer = setTimeout(function () { if (self.gen === gen && self.campaign === c) self.run(from); }, IDLE_RETRY_MS);
      return;
    }
    this.idle = false;
    this.idx = idx;
    var s = c.steps[idx];
    var next = function () { if (self.gen === gen && self.campaign === c) self.run(idx + 1); };
    if (s.type === 'layout') {
      if (s.sig && this.shownSig === s.sig && this.zones.active()) {
        // #1094: the same layout with the same zones is already on the stage. Keep it, so every zone
        // carries on through its own loop; only the step's timer and its layout log start again.
        this.logLayout(s);
        this.timer = setTimeout(next, s.durationMs);
        return;
      }
      // The full-screen player gives the stage up first (its AVPlay session closes in clearStage).
      // Every play of the step leaving ends before this one's start: its item or zones, its layout.
      this.player.endStep();
      this.player.stop();
      this.zones.clear();
      this.endLayout();
      this.zones.onItemShow = null;
      this.zones.campaignLog = this._zoneLog(s.layoutId);
      // The step timer first: a step that fails to draw still moves on.
      this.timer = setTimeout(next, s.durationMs);
      this.zones.invalidate();
      try { this.zones.render(s.layout, s.assignments); } catch (e) { /* the next step draws again */ }
      this.shownSig = s.sig;
      this.logLayout(s);
      return;
    }
    // A full-screen step: one item through the playlist player, which logs it like any item.
    this.shownSig = null;
    this.zones.onItemShow = null;
    // Only when zones are up: clear() empties the shared stage, and from one full-screen step to the
    // next the player swaps its own content (an image is decode-gated, never cleared to black first).
    // clear() ends the zone plays first, then the layout row ends.
    if (this.zones.active()) this.zones.clear();
    this.zones.campaignLog = null;
    this.endLayout();
    // A clip plays to its end (the player calls `next`); the timer is only a safety net. Anything
    // else lasts its duration (the player's own dwell may end it first: whichever comes first wins).
    this.timer = setTimeout(next, isVideo(s.item) ? Math.max(s.durationMs * 3, VIDEO_SAFETY_MIN_MS) : s.durationMs);
    try { this.player.playStep(s.item, next); } catch (e) { /* the step timer moves on */ }
  };

  /*
   * The app came back from the background and a media element could not simply resume
   * (PlaylistPlayer.resume's onReplay): draw the current step again without moving the campaign on.
   */
  CampaignPlayer.prototype.remount = function () {
    var c = this.campaign;
    if (!c || this.idx < 0) return;
    var s = c.steps[this.idx];
    if (!s) return;
    if (s.type === 'item') { this.player.playCurrent(); return; }
    this.zones.invalidate();
    this.zones.render(s.layout, s.assignments);
  };

  root.StCampaign = {
    parse: parse, itemsOf: itemsOf, payloadItems: payloadItems, signature: signature, layoutSig: layoutSig,
    stepAllowed: stepAllowed, nextAllowed: nextAllowed, durationMs: durationMs, isVideo: isVideo,
    IDLE_RETRY_MS: IDLE_RETRY_MS
  };
  root.CampaignPlayer = CampaignPlayer;
})(typeof window !== 'undefined' ? window : this);
