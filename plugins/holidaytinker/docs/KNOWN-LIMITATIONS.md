# HolidayTinker: known limitations (0.11 experimental)

## Not built, by design or because the plugin API does not allow it safely

- **Guest photo uploads.** The kiosk door caps bodies at 16 KiB; HolidayTinker does not chunk or
  otherwise work around it. Editors upload photos in the dashboard. A core "plugin upload door" with
  its own size limit, fence and quarantine would make guest photos possible.
- **Internet-facing participation.** Guests must be on a network the LAN fence allows.
- **Zip install.** The plugin has `lib/` modules; install bundled or as a drop-folder.
- **A live TimeTinker connection.** Only the explicit public-archive import exists. Imported
  memories are copies: a later hide or delete in TimeTinker reaches HolidayTinker screens only when
  the operator reconciles with a fresh archive. A cross-plugin interface is proposed in
  TIMETINKER-INTEGRATION.md.
- **Signed archives.** HolidayTinker re-checks every rule in a TimeTinker archive but cannot prove the
  file was not edited.
- **Dashboard translations.** Plugin pages have no i18n mechanism; all strings are in
  `public/strings.js` (English), keyed for translation. Screen strings come from the pack's
  `strings/en.json`.
- **A pack picker.** Only one pack exists (Christmas); "New experience" uses it.
- **New renderers from packs.** Packs choose among the four built-in backgrounds; a new look is code.

## Built, with limits

- **Hardware.** Tested in headless desktop Chrome at many screen sizes (800x480 to 3840x2160,
  portrait, ultrawide), with CPU throttling, and in a sandboxed iframe as players mount widgets.
  **Not tested on real Android, Tizen, webOS, BrightSign, Raspberry Pi or Fire TV players** (see the
  hardware acceptance checklist). The engine is ES5 (checked); flexbox `gap`, `aspect-ratio` and
  `min()` have feature-detected fallbacks for Tizen 4 to 6 and webOS 4 to 6, which were not seen on
  those engines. Start low-end players at "Low power" or "Static".
- **Messages on screens** are the 60 most recent approved ones (a deliberate window, so a guest sees
  their new message soon). Older approved messages stay in the dashboard and can be saved as memories.
- **Memories on screens** are all of them, 100 per page, in year order; a full pass through 500
  memories at 10 seconds each takes about 80 minutes. The year strip shows up to 12 years around the
  memory on screen.
- **Saving is write-behind.** A change is in memory at once and on disk a moment later (coalesced,
  atomic). A power cut in that moment loses that last change, never the file.
- **CJK and Greek greetings** in the rotating greeting list need fonts the device may not have.
- **The poll endpoint is not real time.** Screens poll every 20 seconds (4 seconds while a demo or a
  game is live), so a reveal or a vote appears within a few seconds, not instantly.
- **Trivia timer** is enforced by the server with 2 seconds of grace; the bar on screen is cosmetic.
- **Secret Santa**: the organizer sees all claim codes at the draw (shown once) and could look up a
  match; the dashboard shows whether each code has been opened.
- **Bingo** does not detect a winning line; guests shout it. Cards are per phone (or printable).
- **Guess Who** has no scores, only reveal.
- **The family tile** relies on core's data-source placeholders; it was not exercised end to end in
  this build's tests.
- **Backups** do not include photo files.
- **Audio**: the fireplace crackle uses the browser's autoplay rules. Players allow autoplay; a
  desktop browser may keep it silent until a click.
- **Accessibility** of the dashboard page was checked by inspection (labels, roles, focus, reduced
  motion), not with a screen reader or an automated audit tool.

## The Christmas cabin (0.11)

- **Page size.** Cabin pages (fireplace, countdown, whole experience, demo) carry the two
  illustrations as data: URLs, about 1.0 MB of HTML (about 0.7 MB on the wire when the proxy
  compresses it, as nginx on alpha does). It is cached by players (the render is
  immutable), so this is once per widget per screen, but the first load on a slow link takes longer.
- **Memory.** While the cabin shows, the page holds about 20 MB of decoded artwork and canvases
  (13 MB on Low power), shared by every cabin scene and released when the page closes. Start
  low-memory players (Vega / Fire TV Stick, BrightSign Series 4 HD models, older Android sticks,
  Tizen 4, webOS 4) at **Low power or Static**, or untick the cabin.
- **CPU.** The fire is a per-pixel noise field, redrawn about 25 times a second (10 on Low power).
  Automatic quality steps down when frames are slow. 4K on a weak player is slow with or without the
  cabin; use Static there.
- **Many stockings.** At 9 and more the embroidery is small; at 16 the stockings are decorative.
- **Fonts.** Embroidery uses Georgia and the device's fallbacks; letters a device has no font for
  show as boxes.
- **Raster players** (Roku, e-paper panels) capture one still with a deadline and do not wait for
  canvas drawing: expect a partial or drawn-fireplace picture. Use the tree or dashboard there.
- **Player mute.** A player's remote mute, wall-follower mute and per-item mute do not reach audio
  inside a widget page on the web player (browsers, Raspberry Pi kiosk, BrightSign, Vega, webOS),
  Android / Fire TV and Tizen; the native Linux/Windows player does mute it. Music is off by default.
- **Upgrades and cached pages.** Players keep a widget page for a year, keyed by the widget's own
  revision: after upgrading the plugin, open and save each HolidayTinker widget once (or wait for the
  next edit) so screens fetch the new page. A core fix is proposed separately.
- **Not seen on real players.** Rendered in desktop Chrome only (including the web player's
  sandboxed frame). The artwork is AI-generated; see `packs/christmas/assets/PROVENANCE.md`.

## Not claimed

No claim of compatibility with any specific TV, player or browser beyond the testing above, of
real-time behaviour, or of suitability for unattended public displays at scale.
