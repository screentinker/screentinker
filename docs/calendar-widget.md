# Calendar widget

A widget for a wall or kitchen screen: today and the next few days from one or more calendars, and
countdowns to what is coming up ("Pizza night, 3 days", "Mia's birthday, 9 days"). Issue #1002.

## Setting it up

1. **Add your calendars.** Each calendar is an iCalendar data source of the workspace. Either open
   *Widgets, New widget, Calendar* and use *Add a calendar by its address*, or create one on the
   *Data sources* page with the type *iCalendar / Webcal (.ics)*. Use the calendar's iCal address:
   - Google Calendar: the calendar's settings, *Secret address in iCal format* (or *Public address*
     for a public calendar).
   - Outlook / Microsoft 365: *Settings, Calendar, Shared calendars, Publish a calendar*, the ICS link.
   - iCloud: share the calendar as a *Public calendar* and copy the `webcal://` link.

   A secret address works like a password: anyone who has it can read the calendar. It is kept in
   the data source on the server. It is never sent to a screen, it is not part of the widget, and
   members with read-only access see only its host.
2. **Pick the calendars** the widget shows, a colour for each, and whether every event of a calendar
   counts down (useful for a birthdays or holidays calendar).
3. **Countdown words**: events whose title contains one of them count down too, from any calendar
   (`birthday, holiday, pizza night`). A repeating event counts down to its next date only.
4. Choose how many days to show (1 to 7), how many countdowns (0 to 6) and how far ahead they may
   be, the time format, an optional language for dates, a dark or light look, and the time zone.

## How far ahead, and how many events

The widget shows what the data source holds. An iCal source reads *Lookahead (Days)* ahead and keeps
at most *Most events kept* (1 to 200, 10 unless changed) of the next events, repeating ones included;
both are in the source's advanced options. *Add a calendar* creates the source with 60 days and 200
events, or 365 days when you tick the birthdays and holidays box. For a busy calendar with daily repeating events, keep the countdown dates (birthdays,
holidays, trips) in a calendar of their own so they are not crowded out of the 200.

Cancelled events are left out, and so is a single cancelled date of a repeating event.

Repeating events are expanded on the server within a fixed budget per calendar (about 20000
occurrences). An ordinary calendar never comes near it. When a calendar does (an event that repeats
every minute, or thousands of daily ones), only the densest series are cut, each to a shorter window
that still holds today and tomorrow or its next few occurrences; the other events are unaffected.

## Time zone

By default the screen's own time zone (set in Device Info, or else the zone the screen reports), so one widget
can serve screens in different places. A fixed zone can be chosen instead. The server sends the
zone's offsets for the next 400 days with the page, so the day boundaries and daylight saving time
are right on every player, including ones without time-zone data of their own. Times are shown in
12 or 24-hour format as usual for the language, or as chosen.

## Updates and offline

The server fetches each calendar on the data source's interval (15 minutes unless set), through the
same SSRF guard, size limit (2 MB) and timeout as every outbound request. When an event the widget
shows changes (one is added, moved, renamed or removed, or has finished), the screens showing the
widget reload it. The source's own status fields (*Busy*/*Available*, the current and next event),
which change every time an event starts, do not reload it. The page itself fetches nothing: the events are in it, and
the screen works out every minute which day it is, what has finished and how many days are left.
A screen that loses its connection keeps showing the last calendar it received; a calendar that
cannot be fetched keeps its last good copy.

## What it shows, and what it does not

Each event shows its time (or *All day*), its title and, optionally, its location. Descriptions,
attendees and organisers are not shown. A data source in *Privacy Mode* shows *Busy*
instead of titles. The words on the screen ("Today", "All day", "Coming up") are English for now;
dates and times follow the chosen language.

The rendered page, like every widget's, can be opened by anyone who has the widget's link, so it is
sent with a private cache policy and an isolating sandbox. Event text is treated as untrusted (anyone
can send an invitation): it is never interpreted as HTML.

## Not in this version

- Google or Microsoft 365 accounts. The existing Google and Microsoft connections are for meeting
  room calendars (a service account or app registration per organization, see
  [room-booking.md](room-booking.md)), not personal or family calendars, so this widget uses the
  calendar's iCal address. Reading a connected account's calendars would need new sign-in scopes.
- Translated on-screen words.
- Samsung SSSP3 (2012-era Tizen) panels: their player only plays the widget types validated on that
  hardware, and the calendar is not one of them yet.
