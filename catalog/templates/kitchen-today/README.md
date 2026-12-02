# Kitchen wall: Today

A family dashboard for the kitchen wall. A big clock and the date, today's weather, what is coming
up and two countdowns, laid out for a 1920x1080 screen and still readable on a tablet at arm's
length. Part of the **Kitchen wall** pack (Today, Photo memories, Dinners and notes, Night mode).

**Kind:** slide (declarative, no code runs). Works on every ScreenTinker player that shows slides.

![preview](thumbnail.png)

## Before you use it

Create a data source of type **Weather** (Data Sources, New, Weather) with your location, units
and language, then pick it in **Weather data source**. The icon, temperature, condition and today's
high and low come from it. The condition follows its language; the words for High and Low are
settings you type in, so translate them there. Until the data source has synced once, the
temperatures show only the suffix (a stray `°`); that clears on the first sync.

## Sample text, and what is still typed in

The **Events** list and the two **countdowns** ship with sample entries, and the card says so with
the **Sample notice** line. Type your own, then clear the notice.

The events are plain text for now. A version that reads a calendar is planned; until then, keep
the list short (one line each, about 26 characters fits a line and about 13 lines fit the card).
The countdowns are live: they tick down to the date you give and then show your "arrives" text
(`It's here!`) until you change it, so update or clear a countdown once its date has passed.

Give each countdown date your UTC offset, for example `2027-06-25T15:00:00-05:00` for 3 pm in
Chicago in summer. The **Clock timezone** setting is for the clock and date only and does not
apply to countdowns: a date without an offset is read in the server's own timezone.

## Settings

| Setting | Type | Default |
| --- | --- | --- |
| Weather data source | data source (required) | none |
| Temperature suffix | text (4) | `°` |
| Word for the high / low | text (12) | `High` / `Low` |
| Events heading / Events | text (18) / textarea (300) | `Coming up` / sample events |
| Sample notice | text (48) | `Sample events and dates. Edit them in settings.` |
| First / second countdown: what, when, shown when it arrives | text (28 / 40 / 15) | `Summer holiday` 2027-06-25, `Camping trip` 2027-04-09 (both at UTC+00:00), `It's here!` |
| Clock timezone / Date language / Clock format | timezone / locale / select | the screen's own / 12-hour |
| Background / Card / Text / Accent colour | colour | `#F5EFE4` / `#FFFFFF` / `#1E2A32` / `#A3431B` |

**Light or dark.** The defaults are a light, warm wall. For a dark one use background `#111820`,
cards `#1D2833`, text `#F4EEE3` and accent `#F2B36B`. Both palettes pass the WCAG AA contrast
check (4.5:1 for every line of text). The accent colours small text too, so keep it dark on a light
background and light on a dark one.

## How it reads the data

`{{ds:{{param:weather}}.icon}}`, `.temperature`, `.condition`, `.day0_high` and `.day0_low`. The
icon is the data source's emoji, drawn by the player's own emoji font.

Licence: MIT (see `LICENSE`).
