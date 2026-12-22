# Christmas pack: asset provenance

The Christmas cabin (fireplace and countdown backgrounds, on by default) uses **two bundled
illustrations**, embedded in the screen page so it needs no extra request:

| File | What | Origin |
| --- | --- | --- |
| `lib/cabin.jpg` (1672x941) | A log cabin at night: tree, window, stone fireplace, mantel | AI-generated illustration, supplied with the "Letters by the Fire" visual design (2026-12-20) and approved by the project owner |
| `lib/socks.jpg` (400x200) | Three knitted stockings, used as the texture for every stocking | Same |

The fire, embers, sparks, candlelight, tree lights, snow and the embroidered names are drawn over
them at run time by `lib/client/cabin.js`. The generator was not recorded with the files; on
2026-12-21, before the 3.5.0 release, the project owner confirmed that they are AI-generated work
and cleared them for distribution with the plugin. No logos, signatures or real places appear in
them.

Unticking "Christmas cabin artwork" uses the original drawn art described below.

The lakeside tree (`lib/pines.jpg`) and observatory (`lib/observatory.jpg`) are original
AI-generated illustrations from OpenAI image generation, December 2026. The plugin draws moving
lights, snowfall, ornaments and the simulated route on top. No NORAD artwork is bundled.

The remaining local graphics are drawn at run time by HolidayTinker's own code (`lib/client/*.js`,
written for this plugin, MIT like the rest of ScreenTinker):

| Visual | How it is made |
| --- | --- |
| Snowfall, stars, moonlight, bokeh lights | Canvas 2D particles and gradients |
| Ornaments, the tree, the star, stockings, presents | Canvas 2D paths |
| The fireplace, flames, logs, embers | Canvas 2D: layered noise-driven flame shapes and particles |
| The winter landscape | Canvas 2D layered hills and pines |
| North Pole Operations map | Original stylised islands drawn from fixed control points; place names are fictional |
| Radar, gauges, terminal text | Canvas 2D and DOM text |
| Demo "photos" | Procedural illustrations (snowman, tree, cocoa, gifts, sled, cookies), no photographs |

Typography uses the fonts already on the device (`Georgia`, `system-ui`, `DejaVu Sans Mono` and
their usual fallbacks). Fonts are local. The optional website and radio connect externally.

Text: the trivia questions, polls, bingo phrases, checklist and log lines were written for this
pack. Folklore figures (Santa Claus, reindeer named in the 1823 poem "A Visit from St. Nicholas")
are public domain. No trademarked or copyrighted film, song or character is used.

Audio: none bundled. The fireplace can play a crackle file the operator supplies from their own
content library; it is silent by default.
