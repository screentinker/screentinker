# HolidayTinker and TimeTinker

HolidayTinker works fully without TimeTinker. When a family also uses TimeTinker (the time-capsule
plugin), past Christmases can come back as memories.

## What exists today: an explicit, file-based import

The plugin API offers no supported way for one plugin to call another, and HolidayTinker will not
read TimeTinker's database or files. So the integration is something a person does on purpose:

1. In TimeTinker, export a **public** archive (`scope: "public"`). TimeTinker builds it with its own
   display filter: only revealed campaigns, approved entries, and entries whose authors chose a
   public visibility and consented.
2. In HolidayTinker, **Memories > Import from TimeTinker**, choose the file.

HolidayTinker then checks everything again rather than trusting the file:

- it refuses anything that is not `format: "timetinker-archive"`, `version: 1`, `scope: "public"`;
- it skips campaigns without a reveal date, and entries without `consent_public: true` and a public
  visibility (`public_anonymous`, `public_attributed`, `event_display`);
- it keeps an author's name only for `public_attributed` entries whose author chose attribution;
- it cleans and caps the text, skips duplicates, and records the source as "timetinker".

Private or sealed entries are never in a public archive, and would be refused if they were.

## What it gives you

"Christmas through the years": memories grouped by year with the question they answered ("What are
you thankful for?", "What do you think you will be doing next Christmas?"), shown by the memories
scene with a strip of the years along the bottom.

## Proposed live interface (not built)

A future core feature, a **declared cross-plugin read interface**, would let the integration happen
without files:

- TimeTinker would declare in its manifest a read-only provider, for example
  `provides: [{ id: "timetinker.public-memories", scope: "workspace" }]`, whose answer is exactly
  what its public export contains.
- Core would expose `api.consume("timetinker.public-memories", { workspaceId })` to plugins that
  declare they consume it, passing only the workspace core resolved for the request, enforcing
  workspace authorization, and returning nothing when the provider is disabled.
- HolidayTinker would call it from a dashboard action (never from widget render) and apply the same
  re-checks as the file import.

With that, HolidayTinker could also show "a capsule opens in N days" for TimeTinker campaigns that
are scheduled but not yet revealed (dates only, never content), and offer "Create a Christmas
capsule" as a link into TimeTinker's own page. None of this exists today; the file import is the
supported path.
