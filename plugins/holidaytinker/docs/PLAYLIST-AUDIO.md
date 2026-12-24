# Christmas playlist audio and NORAD

Apply this change after the winter artwork patch. Deploy the web player and HolidayTinker together. Restart the server to reload plugin code and reopen the player and dashboard. Devices with bundled player code need the updated player build. No TimeTinker data changes or new widget type are needed.

## Continuous sound

Every player keeps one soundtrack across the run. The web player (browsers, BrightSign, the
Raspberry Pi Chromium kiosk) does it itself. The Android app, Tizen and the native Linux, Windows
and macOS players receive it from the server as the same continuous music bed a slide deck uses
(server/lib/festive-audio.js), and the HolidayTinker page then stays silent; their player mute,
volume and wall rules apply. An Android app too old to declare the bed keeps the page's own audio.

1. Use a fullscreen playlist. Start with a HolidayTinker fireplace or whole experience. Choose one radio station or supply the ID of an uploaded audio track. Set a nonzero volume and leave mute unchecked.
2. Follow it with the countdown, a TimeTinker screen and the tree. Leave radio off and the library ID empty on those widgets to inherit. Choosing the same station again changes the volume without restarting. A different station replaces the current one.
3. A muted HolidayTinker widget or widget volume zero stops the soundtrack. It starts again when a configured source next appears. Player mute, wall follower rules and emergency suppression still apply. If prompted, enable sound on the player.

Only contiguous fullscreen HolidayTinker and TimeTinker items share this audio. Leaving the run, removing the source or changing its revision ends the bed. A player starting on TimeTinker waits for the first configured HolidayTinker source. Multizone, video wall, older players and externally linked library URLs retain their original audio behavior. Use a standard uploaded file for continuity. Library audio can back up a live station. The radio requires internet and appropriate permission for the intended setting.

## NORAD Tracks Santa

Open HolidayTinker → Christmas → North Pole Operations. Check **Show NORAD Tracks Santa in the observatory** and save that card. Open North Pole Operations on the fullscreen web player with the observatory artwork enabled. A whole experience shows the site only during its North Pole or arrival scene. The QR remains off by default.

The experience switch applies on the next feed update. A widget with its own NORAD option checked still opts in independently. Clear both settings to disable it everywhere. Dashboard snapshots stay local. The simulated journey is independent of the external website.

The updated web player loads the fixed official site in its own frame so it can access its own storage. The HolidayTinker frame remains sandboxed. On players that open the widget page directly, such as Android, the page loads the site in its own frame with the same storage access. A player that runs the page inside a sandboxed frame, such as a Samsung TV playing its saved copy, can still show an empty panel. Visitors may see a consent dialog, seasonal landing page or unavailable content. Test from the venue before unattended use. Leave the option off for an entirely local observatory.

## Quick verification

Run from the repository root with the server dependencies installed and Chrome available.

    node --test server/test/christmas-playlist-audio.test.js server/test/plugin-holidaytinker-cabin-browser.test.js

On a real player follow the sequence above for two loops. Confirm a single radio request, no audible restarts, correct mute and no audio on an unrelated item. Toggle NORAD on and off on an already open North Pole screen. Check that the external frame closes on scene change.
