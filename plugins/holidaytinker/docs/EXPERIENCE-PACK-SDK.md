# Experience packs

A pack describes one celebration. It is **data only**: a folder of JSON files under
`plugins/holidaytinker/packs/<id>/`. HolidayTinker reads only `.json` files inside the folder,
validates every value, copies it into a fresh object of known shape, drops anything unknown, and
freezes the result. A pack cannot run code, load a URL, or reach outside its folder.

A broken pack is skipped with a log line; the others load.

## Layout

```
packs/<id>/
  manifest.json            required
  themes/themes.json       palettes and which renderer each uses
  strings/en.json          every word screens show
  strings/greetings.json   optional rotating greetings
  activities/trivia.json   optional built-in quiz
  activities/polls.json    optional starter polls
  activities/bingo.json    optional bingo phrases (24 or more)
  scenes/morning.json      optional "morning" reveal wording
  scenes/northpole.json    optional journey simulation
  scenes/demo.json         optional demo sequence and fictional family
  assets/PROVENANCE.md     where every asset came from (required for anything bundled)
```

## manifest.json

```json
{
  "format": "holidaytinker-pack", "version": 1,
  "id": "halloween", "name": "Halloween", "edition": "Halloween 2027",
  "description": "...",
  "season": { "from": "10-01T00:00", "to": "11-02T00:00" },
  "recurrence": "yearly",
  "target": { "label": "Halloween", "at": "10-31T18:00", "hold_hours": 6 },
  "default_theme": "spooky", "default_scene": "countdown",
  "themes": "themes/themes.json",
  "timeline": [
    { "id": "build-up", "label": "October: countdown", "from": "10-01T00:00", "to": "10-31T17:00", "scene": "dashboard", "sections": ["countdown", "photos"] },
    { "id": "night", "label": "Trick or treat", "from": "10-31T17:00", "to": "11-01T00:00", "scene": "greeting" }
  ],
  "scenes": [{ "id": "countdown", "label": "Countdown" }],
  "activities": ["trivia", "polls"],
  "content": { "strings": "strings/en.json", "trivia": "activities/trivia.json" }
}
```

Rules:

- `id`: 2 to 40 lowercase letters, digits and dashes; the folder name must match.
- Moments are local wall-clock `MM-DDTHH:MM`, yearly. Feb 29 falls on Feb 28 in common years. A range
  whose end is before its start runs across New Year.
- `scene` must be one HolidayTinker draws: `countdown`, `dashboard`, `fireplace`, `tree`, `photos`,
  `messages`, `dinner`, `trivia`, `activities`, `memories`, `northpole`, `morning`, `greeting`.
- Dashboard `sections`: `clock`, `countdown`, `dinner`, `greeting`, `messages`, `photos`,
  `activities`, `qr`, `family`.

## themes.json

```json
[{ "id": "spooky", "name": "Spooky", "description": "...", "renderer": "winter", "font": "serif",
   "palette": { "bg": "#120a1f", "bg2": "#2b1640", "accent": "#ff8a1f", "accent2": "#7a2bd1", "text": "#f6efe6", "muted": "#bfa9d9", "light": "#ffe0b3" } }]
```

`renderer` chooses the background drawing: `classic` (ornaments, bokeh, snow), `winter` (moon, hills,
pines, layered snow), `northpole` (mission-control grid), `cozy` (warm room, string lights, embers).
Colors must be `#rrggbb`. An unknown renderer becomes `classic`.

**A genuinely new look needs a new renderer**, which is code: a contribution to
`lib/client/draw.js` (ES5, reviewed like any plugin code), not something a pack can carry. That keeps
packs safe to share.

## strings/en.json

Flat keys (`[a-z0-9_]`), text values up to 200 characters, `{name}` style placeholders. Copy the
Christmas file and translate or rewrite; a missing key shows the key itself, so keep all of them.

## Content files

- `trivia.json`: `[{ "id": "t01", "q": "...", "choices": ["A", "B", "C", "D"], "answer": 2 }]`
  (2 to 4 choices; `answer` is the zero-based index).
- `polls.json`: `[{ "id": "p-candy", "q": "...", "options": ["...", "..."] }]` (2 to 6 options).
- `bingo.json`: a list of phrases, at least 24.
- `morning.json`, `northpole.json`, `demo.json`: see the Christmas pack; every field is optional and
  falls back to a sensible default. North Pole route points are 0 to 1 map coordinates and fictional
  names. Demo `sequence` steps use `intro`, `countdown`, `tree`, `photos`, `trivia`, `northpole`,
  `arrival`, `delivery`, `reveal`, `messages`, `memories`, `closing`.

## Checklist for a new pack

1. Copy `packs/christmas` to `packs/<id>` and change the `id` everywhere.
2. Rewrite strings, themes and the timeline. Keep content family-friendly and original.
3. No copyrighted characters, film or song assets. Document every asset in `assets/PROVENANCE.md`.
4. Restart; the dashboard's "New experience" offers the first pack today (a pack picker is on the
   roadmap). Check `node --test test/plugin-holidaytinker-unit.test.js` still passes.
