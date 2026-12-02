# Kitchen wall: Dinners and notes

The week's dinner plan, one line per day, beside a notes card for reminders and the shopping list.
Everything is plain text you type in the settings; there is nothing to connect. Part of the
**Kitchen wall** pack (Today, Photo memories, Dinners and notes, Night mode).

**Kind:** slide (declarative, no code runs). Works on every ScreenTinker player that shows slides.

![preview](thumbnail.png)

## Settings

| Setting | Type | Default |
| --- | --- | --- |
| Heading | text (24) | `This week's dinners` |
| Monday ... Sunday: day label | text (10) | `Mon` ... `Sun` (full names such as `Wednesday` or `Donnerstag` fit too) |
| Monday ... Sunday: dinner | text (24) | sample meals, `Pizza night` on Friday |
| Notes heading / Notes | text (16) / textarea (250) | `Notes` / sample reminders |
| Date timezone / Date language | timezone / locale | the screen's own |
| Background / Card / Line / Text / Accent colour | colour | `#F5EFE4` / `#FFFFFF` / `#E6DDCF` / `#1E2A32` / `#A3431B` |

A dinner is one line: the 24 characters the setting allows fit it. The notes card fits about 22
characters a line and a dozen lines. Leave a day's dinner empty to show just the day.

**Light or dark.** The defaults are a light, warm wall. For a dark one use background `#111820`,
cards `#1D2833`, lines `#3A4754`, text `#F4EEE3` and accent `#F2B36B`. Both pass the WCAG AA
contrast check.

Licence: MIT (see `LICENSE`).
