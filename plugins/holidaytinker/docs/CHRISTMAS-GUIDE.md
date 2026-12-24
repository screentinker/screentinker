# Christmas 2026: the guide

## Five minutes to a Christmas screen

1. Plugins > HolidayTinker: answer the five wizard questions.
2. Display designer: copy the display code.
3. Widgets > New widget > "HolidayTinker: whole experience" > paste the code > save.
4. Add the widget to the TV's playlist. Done: it follows the Christmas schedule by itself.

Want to see everything now? Overview > **Load the demonstration family**, then **Start demo**: every
screen with this experience plays The Five-Minute Christmas.

## The four looks

- **Classic Christmas:** deep evergreen, warm gold and burgundy, ornaments swinging along the top,
  soft bokeh lights and snow.
- **Winter Wonderland:** midnight blue and silver, a moon with its halo, layered snowy hills and
  pines, mist and three depths of snow, frosted-glass cards.
- **North Pole Operations:** a mission-control screen; terminal cards, a scan line, a grid.
- **Cozy Christmas:** a warm room glow, a string of bulbs, drifting embers.

## Scenes

- **Countdown:** days, hours, minutes, seconds, ticking digits; "Merry Christmas" (with first names if
  you allowed them) all of Christmas Day; then counts to next year.
- **Dashboard:** up to six tiles: clock, countdown, dinner, greeting, messages, photos, coming up, QR,
  a family tile.
- **Fireplace (the Christmas cabin):** an illustrated log cabin at night. Fire moves inside the stone
  hearth with glowing embers and rising sparks, candles flicker on the mantel, the tree's lights
  twinkle, and snow falls outside the window. Fire intensity: gentle, cozy, roaring. Turn off "Show
  the greeting" for a quiet room.
  - **Stockings:** 0 to 16 ("Cabin stockings"; blank gives one per first name, or three plain ones
    when there are none; untick "Stockings on the mantel" for none). Names appear only when personal
    greetings are on, in the order you list them.
  - **Embroidery:** Automatic (names, or initials when space is short), Names, Initials or Blank. A
    name too long to read is embroidered as its initial. From about 9 stockings they are small, and
    at 16 they are decorative: initials are hard to read from across a room.
  - **Music or crackle:** silent unless you select radio or choose an audio item from your content library (paste its
    id), with its own volume and a mute switch. Mute or volume 0 means nothing is even requested.
    Use only audio you have the rights to play where the screen is.
  - Untick "Christmas cabin artwork" for the drawn fireplace instead (also used automatically if the
    artwork cannot load). The artwork travels inside the screen's page, so it needs no internet; see
    KNOWN-LIMITATIONS.md, "Offline", for what a screen does without the server.
- **Countdown over the cabin:** the countdown on a softly dimmed cabin; the same cabin settings.
- **Tree:** lakeside illustration or original drawn tree, light patterns (twinkle, chase, steady, rainbow, warm), baubles, a
  glowing star, presents, snow. Optionally an ornament per approved message or trivia player.
- **North Pole Operations:** the observatory by default. With the observatory off, an original map of fictional islands, the route flown so far, a radar
  sweep around the sleigh, sleigh and reindeer status, cookie reserves, present inventory, next stop,
  the arrival countdown, presents delivered, cookies enjoyed, flight weather, a log and greetings in
  many languages. Always labelled "A playful holiday simulation". The last stop is the general area
  you typed (default "Your neighborhood"); no address, no GPS, no real location.
- **Christmas morning:** "Christmas Eve..." under the night sky, connecting to the North Pole, the
  checklist ticked line by line (with the funny messages if you keep them), DELIVERY SUCCESSFUL,
  confetti and your greeting, then photos and messages. Plays when its schedule line starts, when you
  show it, or when you press Replay. A screen that joins later goes straight to the greeting.
  Reduced motion shows the finished checklist, then the greeting, without confetti or flashing.
- **Dinner countdown:** counts to the meal, then "Christmas dinner is ready!"; override from Overview.
  Optional phone poll "Ready for dinner?".
- **Trivia, games, memories, messages, photos, greeting:** see the operator guide.

## The schedule

| When (local) | Scene |
| --- | --- |
| Dec 1 00:00 to Dec 24 00:00 | Dashboard: countdown, photos, messages, greeting |
| Dec 24 00:00 to 17:00 | Fireplace |
| Dec 24 17:00 to Dec 25 06:00 | North Pole Operations (departure 18:00, arrival 00:30 by default) |
| Dec 25 06:00 to 10:00 | Christmas morning |
| Dec 25 10:00 to Dec 26 00:00 | Dashboard: dinner, photos, messages, coming up |
| Dec 26 to Dec 31 | Memories |
| Otherwise | Countdown |

Every line can be changed, disabled or added to (Schedule tab).

## The Five-Minute Christmas

About 5 minutes 15 seconds: introduction, countdown (accelerated), tree, photo wall (illustrations,
not photographs), trivia, North Pole Operations (the whole night in 45 seconds), sleigh arrival,
delivery checklist, the morning reveal, messages, memories, the closing greeting, then it repeats.
All fictional. Its clock is its own; the real time, the schedule and your data are untouched. The
"Five-Minute Christmas" widget plays it on its own, with no code, for a shop window or a demo booth.


## Live options and the observatory

- In North Pole Operations or Whole experience, keep **Santa’s observatory** on. The countdown,
  destination, progress and glowing marker are a local story driven by your configured times.
  They never claim to show real coordinates. The original operations map remains available.
- Turn on **Try NORAD website in observatory** to request [the external website](https://www.noradsanta.org/?embed=true)
  in the artwork panel on the player. Official tracking is seasonal on December 24, so on
  December 24 and 25 (the screen's date) it opens the site's map page directly. Dashboard
  previews do not make external requests. The nested frame may run scripts and use the website's
  own storage, which the map needs to start. It gets no popups or navigation privileges and no
  access to this page or your server. The website's cookie notice can cover the bottom of the
  map until someone answers it. Offline events remove the frame. A blocked or incompatible website
  can leave a blank panel even online. A cross-origin page cannot reliably detect that. Disable
  the option if this happens. The QR is independent, optional and off by default.
- For radio, edit a Tree, North Pole, Fireplace, Countdown or Whole experience widget.
  Choose Merry Christmas Radio or Happy Christmas Radio and set the widget volume. Both use
  the [station's published MP3 streams](https://www.merrychristmasradio.net/how-to-listen).
  Audio is off by default. Preview, mute and zero volume suppress station requests. Some
  players require a tap to start playback. Use widget mute, since player mute may not reach
  the widget. Choose one audible display in a wall. Only use music authorized for your venue.
- For continuous radio across scenes, use one Whole experience widget. Separate playlist
  widgets reload audio. A local library item can serve as fallback after a stream error or
  20-second stall. Without a fallback the widget retries twice with delays. Tree, countdown
  and observatory use that item only as a radio fallback. With radio off, the existing
  library-only fireplace behavior is unchanged.
- Check your player and network policies before enabling either service. No third-party page,
  station, recording or live data is included in the package. External services can change.
  After installing, restart the test instance and re-save the affected widgets.
