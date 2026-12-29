# Preload the next item

A per-display setting in the screen's settings, **Preload the next item**. It decides how much a
player prepares of the next item while the current one plays, so the change is instant. It is
offered on Android players, on every player that runs the web player (browser, webOS, iOS,
Samsung SSSP, BrightSign, Amazon Vega) and on the native players (Raspberry Pi / Linux, Windows,
macOS).

| Stage | What the player prepares |
| --- | --- |
| **Standard** | What this player did before the setting existed. The dashboard names it: "Standard (on this screen: Images only)" on a web player, "Standard (on this screen: Off)" on Android and the native players, plain "Standard (as before)" on a screen that has never reported what it runs. |
| **Off** | Nothing. |
| **Images only** | The next image is decoded ahead. Android also builds the next slide in a hidden second WebView, the native players in the surface's hidden back slot; its videos show their first frame ([video-poster.md](video-poster.md)) and do not load yet. |
| **Images and videos** | As "Images only", and the next video is loaded ahead: on Android in the second ExoPlayer (and the next HTML bundle is built in the hidden second WebView), on the native players in the back slot (paused on its first frame), on the web player in a hidden `<video>` that the change then shows as it is. Needs the most memory. |

Group sync keeps its own preload of the next clip whatever this says: that one is part of staying in
step.

## Video after video

On Standard the next clip loads at the change, so a video that follows a video waits for that load
with the outgoing clip's last frame on screen (measured on a 28 MB 1080p clip in a desktop browser:
about 0.3 s; less for a small clip). "Images and videos" removes that wait: the web player in
headless Chrome went from about 0.3 s to under 0.1 s between the two clips. It is not made the
default for video after video: Standard is what each player did before the setting existed, and the
web player cannot tell a desktop from a 1 or 2 GB stick or Pi running the same browser, where a
second decoder can cost the clip on screen. Choose it per screen where the hardware has room.

Until #1240, "Images and videos" did not work on the web player for a clip held by the offline
cache: the warmed element revoked its own `blob:` URL (a second `load()` after setting the source
fires `emptied`), so the clip failed and was skipped, and the warmed element was taken out of the
page at the change, which pauses it. Both are fixed (#1240); a warmed clip now waits hidden in the
page until it is shown.

What a transition does with the clip coming in is in [player-parity.md](player-parity.md) ("Video
to video changes").

### A transition into a clip, on Standard (#1240)

One case is loaded ahead on Standard too: on the web player, a clip that a transition leads into
(full screen or in a layout zone) starts loading 3 s before the clip on screen ends, in one hidden
element, so the transition begins as soon as that clip ends. Before, the outgoing clip's last frame
stood still while the next clip loaded ("the player waits for the video to end, pauses, runs the
transition"). Measured in headless Chrome on a desktop with two 5 MB 1080p clips of different
shapes, from the end of one clip to the start of the transition into the next:

| | before | after |
|---|---|---|
| Full screen, Crossfade | 0.20 to 0.23 s | 0.05 to 0.08 s |
| Layout zone, Crossfade | 0.20 to 0.28 s | 0.08 s (the zone fade starts two frames after the clip is placed) |

It is done only where the browser reports at least 4 GB of memory (`navigator.deviceMemory`). A
browser that does not report it (Firefox, Safari, older TV engines) or a smaller device keeps loading
at the change, as Standard always did: there a second decoder in the last seconds of a clip can cost
the clip on screen. "Images and videos" does it whatever the memory, as chosen. "Off" and "Images
only" never do. Never on Amazon Vega, a wall, group sync, or where video plays natively (Samsung
SSSP, BrightSign), the same list as above. A change without a transition is not affected: on
Standard it still loads the next clip at the change. `preload_effective` still reports Standard as
`images`.

## Existing screens do not change

- `devices.preload_mode` is empty (`NULL`) for every screen, and empty is Standard. The migration
  fills nothing in: what "as before" means depends on the player, and a filled-in value would pin a
  screen to it even after its hardware changes.
- The payload carries `preload_mode` only when a stage was chosen, so a screen on Standard gets the
  exact payload it got before. Players read a missing field as Standard, never as Off; that includes
  Android replaying a stored payload offline.
- API: a save that does not name `preload_mode` leaves it alone, `null` or `""` set it back to
  Standard, and an unknown value is refused with 400 (nothing in that save is written).
- Copy settings carries it as it is, Standard included.

## Weak hardware

A chosen stage is used as chosen, on any hardware. The operator picks it for one screen, so the
player does not override it by memory size. On a device with little memory (under 2 GB, for example
a 2 GB TV stick or a Pi 4 with 2 GB, which report a little less), a second decoded page or clip can
cost the one on screen: choose "Images only" or "Images and videos" there only if playback stays
smooth. Standard is not affected, it stays what the player always did.

What a player cannot do is still left out, whatever was chosen: the web player does not warm a second video on Amazon Vega sticks (a second decoder drains their
video memory), on a wall or in group sync, or where video plays natively (Samsung SSSP, BrightSign).

## What the screen actually does

Each player reports the stage it really prepares as `device_info.preload_effective` (stored in
`devices.preload_effective`). When a stage was chosen and the screen does less, the dashboard says
so under the select: a wall, a synced group, zones, or (web player) a device where a second
clip is never warmed. A screen on Standard, or a player that does not report it, shows nothing.
The players send it at registration and again whenever it changes. Saving a stage keeps the stored
report: it says what the screen does, not what was chosen, and a choice that changes nothing on the
screen (a low-memory device moved to "Images only") is never reported again. Right after a save, a
screen that has not applied the new payload yet (offline, for example) may show the note until it
does.

## A slide built ahead

The slide is loaded with `#st-hold` (Images only: its clips do not load) or `#st-hold=media`
(Images and videos: clips load and wait); entrances, exits and clips start when the player calls
`window.__stGo(end)` on showing it (server `lib/slide-render.js` `HOLD_SCRIPT`). Element conditions
keep working while it waits: the page re-checks them every second as usual, and a clip a condition
hides is not started by `__stGo`; the condition script plays it once it is shown. If the slide's
content changes in the meantime, its URL (`rev`) no longer matches and the player loads the new
one the normal way. A page built ahead that failed to load is never shown; the item loads the
normal way and reports its failure as before.

## An HTML bundle built ahead (Android)

On "Images and videos", Android builds the next HTML bundle the way it shows one: the cached
document, loaded with the same null base URL (so the bundle's origin, storage and requests behave
exactly as before), in the hidden second WebView. The change then swaps the two WebViews, so the
bundle appears complete instead of building up on screen after a black frame. A bundle is a whole
page, which is why it waits for "Images and videos" and is not built on "Images only". It also needs memory to spare, checked before every bundle: on a low-RAM device, when
the system reports low memory, or with less than 350 MB free, the bundle loads the old way, at the
moment it is shown. When the system asks the player to give memory back, a bundle built ahead is
dropped first.

The document never passes through the main thread whole. A bundle render is several MB, and handing
it to the WebView in one call held the main thread for a few hundred milliseconds, which showed as a
hitch in the video playing at that moment. The hidden WebView loads a small stub instead, which
fetches the document from a reserved host the player answers off the main thread, and writes it into
itself. The page keeps the stub's origin, which is the same opaque origin as before. When the item
comes up, the player shows the built page without reading the bundle from the cache again. It shows
it once the page has drawn its first frame; a page that has not drawn yet keeps the item before it on
screen for at most a second, then is shown as it is.

The page runs while it waits, hidden, so a bundle that can play sound or video of its own (a
`<video>`, `<audio>`, `<iframe>`, `<embed>` or `<object>`, or audio started from script) is not built
ahead: it loads the normal way, when it is shown. As a safety net behind that check, a page built
ahead may not start media on its own until it is shown. A skip it asks for while hidden (#649, for example
"nothing to show" at load) is kept and done the moment it is shown. While the player waits for a
page to draw, a video on screen holds its frame and its end no longer moves the playlist on. A
bundle that is not cached yet, or that failed to load, is never swapped in: the item loads the
normal way. A playlist that shows the same bundle again keeps the page on screen as it always did.

## Other players

Tizen and Roku have players of their own and do not offer the setting yet; see
[player-parity.md](player-parity.md). On Samsung SSSP and BrightSign the next image and slide are
prepared like in a browser, but a video plays natively, outside the page, so "Images and videos"
works as "Images only" there and the setting says so. The same goes for Amazon Vega, where a
second video decoder is not safe.
