# Kitchen wall: Night mode

A dim, low-glare screen for the evening: a large clock in warm amber on near-black, the date, a
goodnight line and a reminder for tomorrow. Part of the **Kitchen wall** pack (Today, Photo
memories, Dinners and notes, Night mode).

**Kind:** slide (declarative, no code runs). Works on every ScreenTinker player that shows slides.

![preview](thumbnail.png)

## Using it at night

Put it in its own playlist and schedule that playlist for the night hours (for example 21:00 to
06:30) on the kitchen screen, so it replaces the daytime slides. Most panels are still bright on a
black slide, so if yours has a backlight or brightness schedule, turn it down for the same hours.

## Settings

| Setting | Type | Default |
| --- | --- | --- |
| Goodnight line | text (56) | `Sleep well. Lights out at 9:30.` |
| Reminder for tomorrow | text (70) | `Tomorrow: school trip, pack a lunch` (typed in for now; empty hides it) |
| Clock timezone / Date language / Clock format | timezone / locale / select | the screen's own / 12-hour |
| Background / Clock and text / Date and reminder colour | colour | `#05070A` / `#C99A6B` / `#9C8670` |

For a softer glow use background `#1A140F`, text `#F0C79B` and accent `#C2A487`. Both palettes pass
the WCAG AA contrast check while staying dim.

Licence: MIT (see `LICENSE`).
