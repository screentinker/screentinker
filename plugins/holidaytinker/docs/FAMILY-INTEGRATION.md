# HolidayTinker and ScreenTinker's family features

ScreenTinker's family features live in the bundled **family-apps** plugin (chores and reward coins,
groceries and a dinner planner, a notes board, a family wall). HolidayTinker does not duplicate them
and does not read their storage. The connection runs through a supported core mechanism instead:
**data sources**.

## The family tile on the Christmas dashboard

The "HolidayTinker: Christmas dashboard" widget has a **family tile** (heading and text). Its text
accepts data-source placeholders, which core resolves at render time from data sources in the same
workspace. With family-apps installed and a family-apps data source called `family`:

| Put this in the family tile | Shows |
| --- | --- |
| `Tonight: {{ds:family.tonight_dinner}}` | Tonight's dinner from the dinner planner |
| `Tomorrow: {{ds:family.tomorrow_dinner}}` | Tomorrow's dinner |
| `{{ds:family.note_1}}` | The first note on the family notes board |
| `Shopping: {{ds:family.grocery_list}}` | The open grocery list |
| `Chores left today: {{ds:family.chores_left}}` | Chore progress |

Add `family` to the dashboard's sections (widget setting "Sections", e.g.
`clock, countdown, family, messages, photos, qr`).

Without family-apps, or with an empty tile, the tile simply does not appear.

## Calendars and household events

ScreenTinker's iCal data source (core) feeds the same placeholders, so a household calendar's next
event can sit in the family tile too. HolidayTinker's own "coming up" tile lists the experience's
schedule.

## What never reaches a guest

The family tile is part of a screen widget only. Guests' phones receive nothing from family-apps or
calendars, and the participation page has no access to data sources. A family tile shows exactly the
text an editor typed into it, after core fills in the placeholders.

## Holiday meal planning

HolidayTinker's dinner countdown is for the one big meal (its name and time, "dinner is ready", an
optional phone poll). Everyday meal planning stays in family-apps' dinner planner; show both with
the family tile.
