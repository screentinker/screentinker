# HolidayTinker and TimeTinker

HolidayTinker works fully without TimeTinker. When a family also uses TimeTinker (the time-capsule
plugin), past Christmases can come back as memories.

## What exists today: an explicit, file-based import

ScreenTinker's plugin API offers no way for one plugin to call another, and HolidayTinker never reads
TimeTinker's database or files. So the integration is something a person does on purpose:

1. In TimeTinker, **Import and export > Download public archive**. TimeTinker 1.1 builds it with its
   own portability rule: only revealed campaigns; approved entries; a visibility of "publicly, without
   my name" or "publicly, with my name" (never "only at this event", never private); and the author's
   separate consent to "keep it for future memories".
2. In HolidayTinker, **Memories > Import from TimeTinker**, choose the file, **Import**.

HolidayTinker then checks everything again rather than trusting the file:

- it refuses anything that is not `format: "timetinker-archive"`, `version: 1`, `scope: "public"`,
  `consent_model: "explicit-reuse-v1"`. Archives from TimeTinker 1.0 (before reuse consent existed)
  are refused as a whole, so nothing that never agreed to leave its event can arrive this way;
- it skips campaigns not yet revealed (by the file's own reveal times), and entries that are
  event-only, private, without public consent, without reuse consent, or not approved (a backup
  relabelled as public is caught); every refusal is counted by reason and shown;
- it keeps an author's name only for "publicly, with my name" entries whose author chose attribution;
- it cleans and caps the text, never duplicates an entry it already has, and records where each
  memory came from: the campaign and entry ids, the archive's id and export time, when it was
  imported, and the import it belongs to.

## Keeping copies honest: reconcile

An import makes copies. Hiding or deleting an entry in TimeTinker later does **not** change its copy
here by itself: there is no live connection. Instead:

1. Download a fresh public archive from TimeTinker.
2. In HolidayTinker, **Memories > Reconcile with this archive**. You see a list first.
3. **Remove these N** removes the listed copies.

Reconcile removes a copy only when the archive says so:

- the entry is in its campaign's `withdrawn` list (shared before, now hidden, rejected or pending), or
- its campaign is marked `complete` in the archive, the entry is not in it, and the archive is at
  least as new as the newest archive that still contained the entry (it was deleted, or its campaign
  was purged).

It never treats absence from a partial file (a campaign marked incomplete, or campaigns the file does
not contain) as a withdrawal, and never touches memories typed in HolidayTinker or saved from its own
messages. Importing a fresh archive also tells you how many copies reconcile would remove.

Removals are remembered by source id (no text): an **older** archive cannot bring back a withdrawn
entry, and no archive brings back a memory you removed yourself unless you tick "Also bring back
memories I removed before". A newer archive that includes an entry again (re-approved in TimeTinker)
may bring it back. Removal records travel in HolidayTinker backups.

You can also remove a single imported memory, or a whole import (**Memories > Imports > Remove this
import**).

## Memories from before 0.10

HolidayTinker 0.9 recorded neither where an imported memory came from nor whether its author agreed
to reuse. Those copies are **held off the screens** ("waiting for review"). Importing a current
TimeTinker archive confirms the ones whose entries carry reuse consent (they reappear, now with their
source); **Remove all** deletes the rest.

## What remains impossible without a core change

- **Automatic revocation.** A hidden or deleted TimeTinker entry disappears from HolidayTinker screens
  only after the operator reconciles with a fresh archive. Making it automatic needs a declared,
  core-mediated cross-plugin read interface (below).
- **Proving a file came from TimeTinker.** Archives are not signed, so HolidayTinker re-checks the
  rules but cannot detect a file edited by someone with access to it. Imports are an editor action in
  the dashboard; treat archive files like any other private file.

## Proposed live interface (not built)

A future core feature, a **declared cross-plugin read interface**, would let the integration happen
without files:

- TimeTinker would declare in its manifest a read-only provider, for example
  `provides: [{ id: "timetinker.public-memories", scope: "workspace" }]`, whose answer is exactly
  what its public archive contains, including `withdrawn`.
- Core would expose `api.consume("timetinker.public-memories", { workspaceId })` to plugins that
  declare they consume it, passing only the workspace core resolved for the request, enforcing
  workspace authorization, and returning nothing when the provider is disabled.
- HolidayTinker would call it periodically (never from widget render) and apply the same re-checks
  and the same reconcile rules, so revocations would follow within a polling interval.

None of this exists today; the file import with reconcile is the supported path.
