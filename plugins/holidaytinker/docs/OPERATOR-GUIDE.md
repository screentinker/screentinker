# HolidayTinker operator guide

Everything is under **Plugins > HolidayTinker**. Viewers can look (approved items only); workspace
editors change things and moderate; only workspace admins draw Secret Santa names, delete all data, or
restore a backup with "replace everything".

| Tab | What you do there |
| --- | --- |
| Overview | See what screens show now and why. Show another scene for 30 minutes, an hour, three hours or until you switch back. Replay Christmas morning. Dinner is ready / not yet / follow the meal time. Start, pause, skip and exit the Five-Minute Christmas. Load or remove the demonstration family. |
| Experiences | Several experiences per workspace (a home and an office party, say). Enable or disable, duplicate (games start fresh), export one, delete. |
| Christmas | Theme, names, countdown moment, greeting, visual quality, reduce motion, personal greetings (off by default), the meal, Christmas morning wording and length, North Pole departure, arrival and general area. |
| Family and guests | Turn guest participation on, choose whether guests may send messages and whether their nicknames show, the participation notice, how long guest messages are kept, the guest link and QR code, and a new guest code when one leaks. |
| Activities | What the games screen shows. Trivia (built-in and your own questions, individual or teams), polls, gift-opening roulette, bingo (with printable cards), Guess Who, Secret Santa. |
| Photo wall | Upload photos (JPEG, PNG, WebP, 8 MB each); captions; hide or delete; mark a photo as a memory from an earlier year. |
| Messages | Add your own messages; hide or delete any. |
| Schedule | The Christmas timeline: local, yearly lines that pick a scene. First enabled match wins. |
| Display designer | Live preview of every widget in either orientation and each theme and quality; the display code to paste into widgets; a new display code if needed. |
| Moderation | Guest messages waiting for approval; approve or reject one or all. Hiding or removing a message also removes a memory saved from it. |
| Memories | Add memories; save this year's approved messages as memories (guests' only when they ticked "keep it as a Christmas memory"); import a TimeTinker public archive and **reconcile** with a fresh one (see TIMETINKER-INTEGRATION.md); remove one memory or a whole import; review memories held from 0.9. The list says where each memory came from. |
| Settings | The address phones use, time zone, backup and restore, delete all data, recent activity. |

## Screens

Use ScreenTinker's own scheduling for which playlist plays when. Inside a playlist, the **whole
experience** widget follows the Christmas timeline on its own; single widgets (countdown, tree,
fireplace...) always show their scene. Every widget follows overrides and the demo.

A screen that loses the server keeps showing its scene: countdowns keep counting from the last
known clock, and decorative scenes need nothing from the server. It drops guest content at once if
the server says its code is no longer valid (rotated, experience disabled or deleted).

## A typical Christmas

- **December 1 to 23:** the dashboard: countdown, photos, messages, greeting.
- **December 24, day:** the fireplace. Run trivia or a poll after lunch from Activities.
- **December 24, evening:** North Pole Operations until the sleigh "arrives".
- **December 25, morning:** the delivery checklist, the reveal, then photos and messages.
- **December 25, day:** dinner countdown, photos and games; press "Dinner is ready" when it is.
- **December 26 to 31:** Christmas memories.

## Before guests arrive

1. Family and guests: turn guests on, write a short notice, set the address phones use.
2. Show the QR (message wall, dashboard QR tile or the games screen).
3. Keep the Moderation tab open on a phone or laptop; messages wait there until you approve them.
