# HolidayTinker: known limitations (0.9 experimental)

## Not built, by design or because the plugin API does not allow it safely

- **Guest photo uploads.** The kiosk door caps bodies at 16 KiB; HolidayTinker does not chunk or
  otherwise work around it. Editors upload photos in the dashboard. A core "plugin upload door" with
  its own size limit, fence and quarantine would make guest photos possible.
- **Internet-facing participation.** Guests must be on a network the LAN fence allows.
- **Zip install.** The plugin has `lib/` modules; install bundled or as a drop-folder.
- **A live TimeTinker connection.** Only the explicit public-archive import exists; a cross-plugin
  interface is proposed in TIMETINKER-INTEGRATION.md.
- **Dashboard translations.** Plugin pages have no i18n mechanism; all strings are in
  `public/strings.js` (English), keyed for translation. Screen strings come from the pack's
  `strings/en.json`.
- **A pack picker.** Only one pack exists (Christmas); "New experience" uses it.
- **New renderers from packs.** Packs choose among the four built-in backgrounds; a new look is code.

## Built, with limits

- **Hardware.** Tested in headless desktop Chrome at six screen sizes, and in a
  sandboxed iframe as players mount widgets. **Not tested on real Android, Tizen, webOS, BrightSign,
  Raspberry Pi or Fire TV players.** The engine is ES5 (checked) and avoids newer DOM and CSS where it
  matters, but performance and rendering on low-end players are unmeasured. Start low-end players at
  "Low power" or "Static".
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

## Not claimed

No claim of compatibility with any specific TV, player or browser beyond the testing above, of
real-time behaviour, or of suitability for unattended public displays at scale.
