# HolidayTinker (experimental)

**Make every celebration a little more memorable.**

HolidayTinker turns the screens ScreenTinker already drives (a living-room TV, a lobby sign, a video
wall, a tablet on the fridge) into seasonal experiences. **Christmas 2026** is the first experience
pack: a countdown, a decorated tree, an animated fireplace, North Pole Operations on Christmas Eve, a
Christmas morning "delivery confirmed" reveal, family photos and messages, and games guests join from
their phones. The illustrations and the simulated journey travel inside the screen's page and need no
internet; guests, games and new messages need the ScreenTinker server (see
[known limitations](docs/KNOWN-LIMITATIONS.md), "Offline"). Live radio and the experimental NORAD frame
are optional external services.

It is free and open source like the rest of ScreenTinker, optional, and **off by default**.

## Lakeside tree, observatory and radio (0.12.0-experimental)

Edit a **Christmas tree**, **North Pole Operations** or **Whole experience** widget. The illustrated scenes are on by default. Clear their artwork switches for the original tree and map. The NORAD website, QR and radio each have separate controls and start off. Re-save existing widgets to refresh cached pages. Read [the setup guide](docs/CHRISTMAS-GUIDE.md) before enabling external services.

## Christmas mantel (0.11.1-experimental)

In Display designer, choose Fireplace, preview the stockings and save the mantel. Choose zero
to hide them, leave the count empty to follow names (three plain if none), or choose up to 16.
Personal greetings supply the names. Select initials or plain knit for more privacy.
Widgets follow a saved mantel by default. Clear **Follow saved mantel** in a widget to keep
its own settings. Existing experiences retain their time zone. Check it before the countdown.

## Install and enable

HolidayTinker ships **bundled** with ScreenTinker 3.5.0 and later, in `plugins/holidaytinker` of a git
checkout and of the Docker image (`/app/plugins/holidaytinker`): there is nothing to copy. A
**drop-folder** copy in `$DATA_DIR/plugins/holidaytinker` is only for running a different version
than the bundled one (it overrides the bundled copy with the same id) or for a 3.4.x server. It
cannot be uploaded as a dashboard zip (the zip allowlist accepts only `index.js` on the server side).

1. Set `PLUGINS_ENABLED=true` and restart.
2. Admin > Plugins > HolidayTinker > Enable, then restart again.
3. Open **Plugins > HolidayTinker** in the sidebar. The setup wizard takes about five minutes.
4. Widgets > New widget > pick a "HolidayTinker" type > paste the display code from
   **Display designer** > add it to a playlist or layout.

Guests' phones and screens use the plugin's kiosk door, which only answers on the networks your LAN
fence allows (by default: private networks such as home Wi-Fi). See `docs/INSTALLATION.md`.

## What is in it

| Widget | What it shows |
| --- | --- |
| Whole experience | Follows the Christmas schedule: countdown, dashboard, fireplace, North Pole, morning, memories |
| Christmas countdown | Days, hours, minutes and seconds over the Christmas cabin (or the theme's background); "Merry Christmas" all of Christmas Day; rolls to next year |
| Christmas dashboard | Clock, countdown, dinner, greeting, messages, photos, coming up, QR, a family tile |
| Animated fireplace | The Christmas cabin: an illustrated room with fire in the hearth, embers, candlelight, tree lights, snow outside and 0 to 16 embroidered stockings (or the drawn fireplace); silent unless you pick music or a crackle file |
| Christmas tree | Twinkle, chase, steady, rainbow or warm lights; an ornament per message or player |
| Family photo wall | Polaroids under string lights |
| Message wall | Approved holiday messages with an optional QR to send one |
| Dinner countdown | Counts to the meal, then "Dinner is ready!"; manual override |
| Christmas trivia | The host screen for a phone-played quiz, with scores |
| Games | Polls, gift-opening roulette, bingo, Guess Who |
| Christmas memories | "Christmas through the years" |
| North Pole Operations | A playful, clearly labelled simulation of the sleigh's journey |
| Christmas morning | The delivery checklist, the reveal and the greeting |
| The Five-Minute Christmas | Every major scene in about five minutes, with fictional data |

## Documentation

`docs/` has the architecture, installation, operator guide, Christmas guide, experience-pack SDK,
family and TimeTinker integration notes, privacy, and known limitations.

## Licence and provenance

MIT, like ScreenTinker. Four local illustrations ship with the plugin for the cabin, tree and observatory. No
fonts, audio or video are bundled. See `packs/christmas/assets/PROVENANCE.md`.
