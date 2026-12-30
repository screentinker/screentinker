'use strict';

/*
 * ⚠️ BUMP THIS WHEN A WIDGET'S RENDERED PAGE CHANGES (routes/widgets.js render*, lib/hour-cycle.js…).
 *
 * A player caches a widget page by URL, and the URL carries the widget's rev: its updated_at, plus a
 * place salt for widgets that follow their screen (ws/deviceSocket.js). The server marks a rev-pinned
 * render immutable for a year, so a fix to the renderer itself never reached a screen that already
 * had the page: a Raspberry Pi kept showing "00:38 pm" from a clock fixed on the server, and would
 * have until someone happened to edit that widget. Adding this to every rev makes a renderer change
 * a new URL, so each screen fetches the fixed page once and caches it again.
 *
 * Costs one reload of each widget on each screen per bump. Not used for embedded (e-paper) renders,
 * whose cache keys deliberately stay stable so panels do not redraw on an upgrade.
 *
 *   1  12-hour clocks showed 12 o'clock as "00" in 24-hour locales (lib/hour-cycle.js)
 *   2  clocks shrink to fit their zone instead of wrapping; slide widgets can fill their zone
 *   3  slides mark their photos and clips (data-st-cid) and ask the web player for cached copies
 *   4  news: own messages (#912) and a seamless ticker loop with no black gap (#921); curbside order
 *      numbers no longer cut off
 *   5  Power BI dashboards are no longer sandboxed, so Microsoft's frame keeps its origin (#931); a
 *      screen that cached the sandboxed page (immutable for a year) would otherwise keep failing
 *   6  slides ask the web player for their fonts too (FONT_SCRIPT, #972): offline a framed slide had
 *      none, because its own font fetches are never reused
 *   7  behind a login proxy (forward auth in front of the host) that turns a framed page's requests away:
 *      slides report which photos and clips failed, and every other widget page carries the frame
 *      bridge (lib/frame-bridge.js), so a preview can fill them in
 *   8  slide clips carry their video's first frame as a poster (#1102), so a screen shows a still
 *      instead of a black box while the clip loads
 *   9  slides that move or play a clip carry HOLD_SCRIPT, and the exit script counts from the shown
 *      moment, so a player that preloads can build the next slide ahead (docs/player-preload.md)
 *  10  HolidayTinker's NORAD frame keeps its own origin, so the map loads; a screen that cached the old
 *      page would otherwise keep its dark blue panel until someone saved the widget
 *  11  the same frame opens the map by itself on December 24 and 25 (10 went out as a manual patch to 3.5.0)
 *  12  Arabic: room displays carry its words and right-to-left layout, and slide text with right-to-left letters gets
 *      dir="auto"; a screen that cached the old page would keep it until someone saved the widget
 *  13  a slide's condition, tap target and exit are written into its page as typed, and a slide opened on its own is
 *      sandboxed; both are kept with the cached page, so a screen holding the old one would keep it
 */
module.exports = 13;
