# Christmas pack: asset provenance

The optional cabin renderer bundles two locally embedded AI-generated illustrations, lib/cabin.jpg and lib/socks.jpg, derived from the ScreenTinker Christmas cabin study. Snow, fire, glow and embroidery are rendered locally. Audio is operator supplied. The original fallback art is described below.

Everything a screen shows is drawn at run time by HolidayTinker's own code (`lib/client/*.js`,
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
their usual fallbacks). Nothing is fetched from the internet.

Text: the trivia questions, polls, bingo phrases, checklist and log lines were written for this
pack. Folklore figures (Santa Claus, reindeer named in the 1823 poem "A Visit from St. Nicholas")
are public domain. No trademarked or copyrighted film, song or character is used.

Audio: none bundled. The fireplace can play a crackle file the operator supplies from their own
content library; it is silent by default.
