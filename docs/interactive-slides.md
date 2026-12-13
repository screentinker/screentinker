# Interactive slides

A slide can react to touch: each element can **open a web page**, **show another slide of the same
deck**, or go **back to the start** when tapped, and a slide can **wait while someone is using it**.
Code: `server/lib/slide-tap.js` (rules and the in-page script), `server/lib/slide-render.js`
(markup), `server/lib/slide-deck.js` (storage and publish), `server/ws/deviceSocket.js`
(`asInteractiveSlides`), the slide editor (`frontend/js/views/slides.js`). Tests:
`server/test/interactive-slides.test.js`.

## In the editor

- **Slide tab, Interactive:** "Wait while someone is using this slide", and how many seconds
  untouched before it goes back (15 to 3600, default 30).
- **Condition and tap tab, When tapped:** Nothing, Open a web page (http or https only), Show
  another slide (of this deck), or Back to the start.

Publish the deck for taps to reach screens.

## How it plays

The taps run inside the slide page itself (`TAP_SCRIPT`, ES5 for old TV engines):

- **Open a web page** shows the page over the slide in a sandboxed frame (scripts and forms, no
  access to the slide) with a Back bar on top, labelled in the screen's language (its Screen language
  setting; English when it has none).
- **Show another slide** loads that slide's page in place; it remembers where the visitor started.
- **Back** returns to the slide the visitor started on.

The **wait** is the interactive webpage mode (#473). A player that declares
`playback.web_interactive` or `playback.web_interactive_framed` gets a waiting slide as an
interactive webpage at the slide's own address on this server. It then holds the slide while it is
touched and returns after the idle time, exactly as it does for an interactive web page, with no new
player code. The address comes from the screen's own live connection; when it is not known, the
slide plays as before.

Every other player shows the slide as it always has. Its taps still work where a touch reaches the
slide, but the playlist does not wait, so a visitor may be interrupted by the next item.

Not interactive: a slide in a layout zone, on a video wall, or in a synced group (the same limits as
interactive web pages). A translated slide (Screen language) keeps all its taps; "Show another slide"
goes to the translated slide in the same language. A translation approved before this worked has no
such links: approve it again.

## Data

- `template.elements[].tap`: `{ action: 'url', url }`, `{ action: 'slide', slide }` or
  `{ action: 'back' }`. Checked on save and on render; a bad one is dropped.
- `template.interactive`: `{ idle_sec }`, present only when on.
- `template.links`: `{ slideId: widgetId }`, written by publish into each slide widget's config for
  the slides it taps to, never into the deck document. Publish settles every slide's widget id first,
  so a slide can link to a later slide or one published for the first time. A slide without taps
  keeps its exact config, so republishing does not reload screens for nothing.
