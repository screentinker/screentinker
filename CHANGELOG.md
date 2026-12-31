# Changelog

## 3.6.1

3.6.1 closes a hole that let anyone slow a server down without signing in, adds roles limited to chosen
decks and screens, and fixes what a full test pass over the dashboard and the players found.

**Update the server.** Player updates are recommended for Android, BrightSign, Raspberry Pi and Windows.

### Security

- **ws 8.23.4** (GHSA-rx28-c24h-x234, GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525): without a login, someone
  could use up a server's memory or processor time over its live connection. No data could be read. Please update.
- Slides: a slide's voice or music is only ever a file of the slide's own workspace.
- Mail library: a malformed address can no longer send to a different domain than the one checked
  (GHSA-ppgq-hq5v-jvjg). Email over SMTP now uses nodemailer 11, which refuses a sender that is not a full
  address. ScreenTinker reads `SMTP_FROM` as people write it (quoted, a name without brackets, only a name)
  and names it at startup when neither it nor `SMTP_USER` holds an address.

### Added

- **Slides: tell the AI what to change.** Next to "Generate slide" there is now "Change this slide": type "make the headline
  bigger" or "translate it to German" and only that changes. Pictures, animations, data fields and everything else on the slide
  stay as they are. The change is shown at once, one press takes it back, and nothing is saved until you save. Follow-ups such
  as "a bit more" work, and so does a selected element with "make this red". It works with your own AI endpoint, smaller local
  models included, because the model only answers with a short list of changes. (#1342)
- **Slides: Preview shows the deck as it is in the editor**, before it is saved or published, in a window on the same page.
  Screens and the version history are not touched. (#1344, thanks @stoivo)
- **Limited roles cover slide decks and screens.** A member group can be limited to chosen decks, which its members edit and
  publish with pictures from their own folders, and to chosen screens, where they pick which of their playlists plays. They see
  no other deck or screen. Where publishing needs a review, they submit their own playlists and content, see what the reviewer
  said and publish once approved. (#1192)
- **Raspberry Pi: one player per TV.** One Pi can drive a TV on each HDMI port, each with its own player, pairing and playlist
  (or both in one video wall): `sudo screentinker-pi screens add`. Desktop mode only.
- **Raspberry Pi: presence sensor.** A motion (PIR) or presence (mmWave) sensor on the Pi's pins puts the screen in standby when
  nobody has been there for a while, and wakes it when somebody is. Set the pin and the minutes on the screen's Controls tab. It
  stays inside the power schedule, and a sensor that cannot be read leaves the screen on. (#1311, thanks @Bassadin)
- **Hisense commercial displays:** Screen On, Screen Off and power schedules switch the panel through the display's own IP
  Control. On some models (DM66D) Android accepts the sleep command and stays awake, so nothing happened before.
  (#1305, thanks @stefela)
- **Roku:** the player reports what Roku noted when it closed the app, under Recent incidents. `roku/tools/keep-open.py`, run on
  any always-on computer on the same network, opens ScreenTinker again on a Roku that closed it, and with `--keep-awake` keeps the
  app counted as in use. (#1303, #1307)

### Changed

- **Simple view: Upload, Make a sign and News headlines tick no screen for you**, unless you have only one. With nothing ticked the
  button says that it only saves.
- **Android: the app is called ScreenTinker everywhere.** A few places on the device still said RemoteDisplay.

### Fixed

- **Simple view: "Change what a screen shows" no longer changes a scheduled playlist.** While a schedule was running, Replace and
  Add rewrote the playlist of that schedule, on every screen that uses it. They now change the screen's own list, and the page says
  so when a schedule decides what plays right now.
- **Designer: published designs show their QR code and countdown.** They were missing or stood still on the screen. ⚠️ Open and
  publish an existing design once to get them. Typing in a text field no longer loses the cursor, and the Designer fits a phone.
- **A snoozed device warning no longer keeps the red "Needs attention" badge** on the screen's card. The Health tab still lists it.
  (#1375, thanks @rishabdesai)
- **Changing your password no longer signs you out by accident.** A page still loading at that moment could throw away the new
  session. The same goes for two-factor and passkey changes and for signing out other sessions.
- **Leaving an editor with unsaved changes asks first** (layouts, kiosk pages, video walls), and the browser's Back button closes an
  open dialog instead of leaving it on top of the next page.
- **Version history shows names** instead of internal ids, and deleting a playlist or a data source says what still uses it.
- **Schedule calendar:** weekend entries can be moved and resized, the same start and end time means the whole day, and choosing a
  playlist that was never published asks first.
- **A person limited to some folders** can upload in the Simple view and sees the workspace's own name, logo and colours.
- **Totals of data tables are right for numbers with a decimal comma:** 1,5 was counted as 15.
- **Uploaded web pages whose addresses have no quotes** (as many build tools write them) keep their styling and scripts.
- **A screen that plays a smart playlist** no longer says "No content assigned" on its page.
- **A used invite link** opens the dashboard instead of a blank page, the sign-in page follows the light theme, and Members, the
  Simple home and the slide editor's Undo and Redo work properly on a phone.
- **The dashboard keeps the language and theme you chose last** when you change them twice in a row or close the tab right after.
- **All 15 languages are complete again.**

### Players

- **Playlists move on from a YouTube live stream again on Raspberry Pi, Windows and Android.** With "play to end" on, the player
  took the time since the broadcast began for the length of the video and stayed on the stream. It now shows it for the duration
  you set, like the web player.
- **Android: an update left waiting at its install dialog no longer blocks the next one.** On a player that is not the
  device owner, an update that once stayed at "Do you want to update this app?" kept every later attempt from being
  confirmed automatically, so the screen never updated by itself. (#1376, thanks @AndyN7 for the logs that found it)
- **BrightSign: a player update downloaded from the server now installs by itself.** The player fetched it and then waited for a
  power cycle. ⚠️ A player that still has the older launcher needs one last power cycle to get this.
- **BrightSign, with content signing:** the player on the card keeps a second copy of its pairing, playlist and signing state, so a
  start without the browser's saved data no longer leaves it empty.
- **Raspberry Pi, desktop mode:** a player that dies is started again within seconds; before, the TV showed the desktop until the
  next login. The Lite service no longer starts a second player, with a second pairing code, on such a Pi, and `--display` no longer
  stops the player on an X11 desktop. (#1304, thanks @ArjenBMB)
- **Windows:** YouTube live streams with WebView2 recover on their own after the screen is rotated and back, after
  picture-in-picture, and when WebView2 crashes. The taskbar no longer covers the bottom of the picture when the player is started
  again in the background, for example after an update. (#1281, thanks @AndyN7)
- **Samsung:** the server tells a panel the version inside the app package it hands out, not the server's own. With an older signed
  package in place, panels installed the same app again after every server update, and could then skip the real new version.

## 3.6.0

3.6.0 makes the server steadier under load and safer by default. Reports and large deletes no longer
hold up the rest of the server, four privately reported security problems are fixed, and every pull
request and release now has to pass one security gate. It also carries the work merged since 3.5.0:
optional signed content for screens, signed player updates, Arabic, and long-run fixes in the native
Windows and Raspberry Pi player.

**Update the server.** Players need no update for the security fixes. After the upgrade each screen
fetches its slides and widgets once more, because players keep those pages for a long time.

### Security

- Shared storage: browsing and attaching stored objects follows the organization and workspace that
  own the media, on every kind of storage profile. Items already in use keep working. A workspace
  admin no longer sees other workspaces' media on the organization's own profile. (GHSA-7h7r-c86p-vc3q,
  reported by @ksparkbr)
- Slides: values are inserted as text, and rendered slides are served in a sandbox without the
  dashboard's origin. (GHSA-rh8w-r88p-96gj, reported by Arda Furkan İspartalıoğlu, @ardaispartalioglu)
- Workspace import: imported playlists and translations arrive as drafts where the workspace
  requires approval. (GHSA-2w7g-wjgh-7xqh, reported by Tyler Graves, @NotACop38)
- AI background pictures: the route needs editor access, checked before any provider is contacted,
  and is limited to ten a minute. (GHSA-vmp7-f2j8-3q4x, reported by @pacocartones)
- Screenshot data, brand names and the base address of embedded pages are handled as data, not markup.
- Dependencies: minimatch 11.0.25.
- Stream recordings: the one-minute download link now works only in the browser that asked for it, and only
  from the same network. A copied link does nothing for anybody else.

### The security gate

`npm run security:gate` runs the required suites, compares them with the release before, and reports
what a reviewer has to look at. CI runs it as **ScreenTinker Security Gate**; a release cannot
publish or sign files unless **Release Verification** passed for the exact commit
(`docs/security-gate.md`). The release tarball's source now comes from the tag only.

### Faster and steadier server

- Reports and Audience are worked out on a separate thread, and the proof-of-play summary uses the
  daily totals the server already keeps. A long report no longer pauses screens and the dashboard.
- Deleting media or a widget with a long play history works in small steps. ⚠️ A bulk delete that
  fails partway keeps what it had already deleted and says how many; before, it undid everything.

### Fixed

- Slide editor: text opened for editing right after the slide appeared could close by itself and drop
  what was being typed.
- Microsoft 365: files sync when Microsoft leaves out the direct download address (#1340, #1343)
- The sign-in page hides "Forgot your password?" when the server cannot send email (#1327)
- HolidayTinker says when a screen's network is not on the allowed list, and where to change it (#1319)
- Calendars: cancelled meetings, and single cancelled dates of a repeating one, are no longer shown and no longer
  make a room busy (#1346, thanks @otavioturatti)
- TimeTinker's guest QR code keeps a size phones can read on small screens
- No rate-limit warning in the log at startup (#1345)
- Slide images keep their aspect ratio, with a reset button (#1306)
- Proof of play never ends before it starts (#1300)
- Native player: GPU fence leak and decoder memory (#1308, #1333), waking the screen after a restart
  (#1325), Modern Standby PCs stay online (#1326)
- HolidayTinker map and shutdown fixes (#1320, #1302); Tizen store certificate (#1330)

### Added

- Optional signed content for screens with an offline emergency lock, signature checks in the
  players, and player updates signed with the offline release key (#1328, #1329, #1331, #1332, #1339).
  Off until an administrator sets it up.
- Arabic, with a right-to-left dashboard (#1336); more Norwegian Bokmål (#1299)
- The server listens on IPv6 as well as IPv4 (#1310)
- Dependency updates (#1309, #1313 to #1316, #1318, #1334)

Thanks to **@stoivo** (#1299, #1306, #1345), **@Howard20181** (#1310, and the reports behind #1325 and
#1326), **@MashaWaleed** (#1336) and **@airsay** (#1300); to **@Kyks20** (#1340) and **@Omniflux**
(#1327) for their reports; and to **Arda Furkan İspartalıoğlu (@ardaispartalioglu)**, **@ksparkbr**, **Tyler Graves (@NotACop38)** and **@pacocartones**, who reported the
security problems privately.

## 3.5.0

3.5.0 is the Christmas release. Its core is about who can do what and how screens come on the air:
a member group can now be limited to some content folders and playlists, screens can add themselves
to a workspace on first boot with an enrollment key, and players keep about a week of proof of play
while offline. It also brings smoother video-to-video changes on the web player, steadier video
walls, a storage report and USB or SD card media storage on Android, an opt-in WebView2 web engine
for the native Windows player, Norwegian Bokmål, and the fixes from the 3.4.1 release review
(backups, upgrades, scale-out replicas, and screens that lost their pairing on a slow reconnect). It
also ships two optional Christmas plugins, described in their own section below.

Thanks to our outside contributors: **@stoivo** authored 6 of the 129 commits in this release
(#1287-#1291: Norwegian Bokmål, links from playlist items to their sources, the Root folder in the
Content Library); **@airsay** authored 4 (#1278, #1279: honest proof of play on price checkers and the
local cover command); **@be090129** authored 3 (#1272-#1274: the Samsung Tizen 4.0 media cache, AVPlay
and codec reporting); and **@Omniflux** authored 1 (#1280: Android screenshots of the native 4K video
plane). Thanks also to **@gelir95**, whose custom roles request (#1153) led to scoped roles (#1192);
**@HenriqueSantosAzevedo** for the device provisioning discussion (#321) behind zero-touch enrollment
(#1194); **@katelyp** for asking for a week of offline proof of play (#1252); **@AndyN7** for the
YouTube live report on the Windows player (#1281); **@olchinga-de** for the slide that glitched while
fetching data (#790); and the Discord users who asked about the 40-element slide cap (#1277),
reported the pause between videos (#1240) and the full Android TV disk (#1263), and asked for
installable iPhone builds (#1270).

### 🎄 A Christmas gift: TimeTinker and HolidayTinker (optional plugins)

TimeTinker and HolidayTinker are two free, open-source (MIT) plugins, given to the ScreenTinker
community for Christmas. They are **optional and experimental**, made for **local and self-hosted
installations**, and they are **not part of the core product**: nothing in this section changes what
a ScreenTinker server does until an administrator deliberately turns the plugins on. They are **not
enabled on ScreenTinker Cloud** (the hosted service runs with plugins switched off).

- **TimeTinker 1.2.1-experimental: time capsules.** Collect messages and predictions now and reveal
  them on a date you choose, for example next Christmas. A campaign moves from draft to collecting,
  sealed, scheduled, revealed and archived; the reveal runs on the server's clock and survives
  restarts. Guests take part from their phone by scanning a QR code on a screen: they choose a
  question, write a message, pick who may see it, give consent and get a receipt and a countdown.
  Moderators approve, reject, hide or restore entries; predictions keep their original text and can
  be voted on after the reveal (a show of hands, not verified voting). Signed-in members can also keep
  personal capsules that only they can open. Screens get six widgets: countdown, scan to take part,
  reveal, then and now, leaderboard and memories, plus a Christmas snow globe for festive campaigns.
  Templates include Christmas, New Year's Eve, graduation, anniversary, family memories and more.
- **HolidayTinker 0.12.0-experimental: Christmas on your screens.** Thirteen scenes and a "whole
  experience" that follows a Christmas schedule: countdowns, an animated cabin fireplace with
  stockings, a tree, a photo wall, a message wall, a dinner countdown, trivia and games, memories,
  North Pole Operations and a Christmas morning reveal, in four themes (Classic, Winter Wonderland,
  North Pole Operations, Cozy), landscape or portrait. Guests can join from their phones for messages
  (always held for approval), trivia, polls, bingo, Guess Who, a dinner poll and Secret Santa; guest
  participation is off until an editor turns it on. Memories can be typed in, kept from this year's
  messages, or copied from a TimeTinker public archive. "The Five-Minute Christmas" demo runs with
  fictional data. Optional extras, all off by default: a live Christmas radio stream, the NORAD Tracks
  Santa website in a frame (experimental) and a QR code to noradsanta.org.
- **One Christmas soundtrack across a run of plugin screens (core).** Consecutive full-screen
  HolidayTinker and TimeTinker items in a playlist share one music bed instead of restarting it on
  every item: Android, Tizen and the native Linux, Windows and macOS players receive it as a slide
  music bed (when the player declares `playback.slide_audio`), and the web player (browsers,
  BrightSign, Raspberry Pi kiosk) plays it under the usual mute, wall and emergency rules. Zones,
  multizone layouts, walls, interrupts, Roku and embedded players are excluded, and an Android app too
  old to declare the bed keeps the page's own audio (server/lib/festive-audio.js,
  docs/player-parity.md). Plugins get a `playlistAudio()` hook and `ctx.playerAudio` for this
  (docs/plugins.md) (#1283).

**Turning them on.** Both plugins ship in the repository's `plugins/` folder, so they are inside the
3.5.0 Docker image and any git upgrade, but they stay inert behind two gates: the server must run
with `PLUGINS_ENABLED=true` (otherwise the plugin loader never scans for plugins and the plugin APIs
answer 404), and a platform administrator must enable each plugin under Admin > Plugins, followed by
a restart (`plugin_state.enabled` defaults to 0; no migration enables them). On an instance that
already runs with `PLUGINS_ENABLED=true`, they appear in that list as disabled entries and nothing
reaches users until they are enabled. See plugins/timetinker/README.md and
plugins/holidaytinker/README.md.

**Where the data lives.** Each plugin keeps its data in `$DATA_DIR/plugin-data/<plugin>` (a 0700
directory), not in the main ScreenTinker database: TimeTinker in its own SQLite file (with seven
daily snapshots), HolidayTinker in one JSON file per workspace plus a photo folder. Disabling a
plugin keeps its data; re-enabling restores it. ⚠️ **`scripts/backup.sh` does not back up plugin
data** and it is not in the organisation export: use each plugin's own backup and restore tools.
Workspaces stay isolated (another workspace's ids answer 404), and deleting a workspace removes its
plugin data (with a 7-day sweep for leftovers).

**Privacy.** The plugins' server code makes no outbound requests, sends no telemetry or analytics and
uses no AI; QR codes and fonts are local. Guests' messages need their consent and a moderator's
approval (moderation can be switched off per TimeTinker campaign, and that change is audited);
TimeTinker entries are private by default, public display and reuse in a public archive are separate
opt-ins, and a TimeTinker participant key is stored only as a keyed hash. HolidayTinker removes guest
messages and sessions after a retention period (30 days by default, 1 to 400 days). Only editors
upload photos to HolidayTinker (JPEG, PNG or WebP, 8 MB and 40 MP at most); each is re-encoded
without EXIF or location data and the original is deleted. The optional radio and NORAD frame are
fetched by the screen itself, so those providers see the screen's IP address and browser. Pages
cached by players do not carry guest names or entry text; display codes and the household name do
appear in them.

**Security.** Dashboard APIs run behind ScreenTinker's sign-in, tenancy and scoped-role checks, with
each plugin checking roles per action (viewers see only approved items; deleting, restoring with
"replace everything", rotating codes and the Secret Santa draw are admin actions; TimeTinker personal
capsules are private to their owner even from workspace admins). Screens and phones use a no-login
door with a per-sender rate limit (240 a minute), a 16 KiB body limit, the workspace LAN fence and
purpose-bound codes, so screens and phones on the public internet are refused unless an
administrator lists their addresses in the LAN fence. A person limited by a scoped role (#1192) is
refused the plugins entirely. Member groups only hide a plugin's sidebar link; they do not restrict
its API. Screens send their display code in the page address (`?k=`), so it can appear in proxy
logs; codes can be rotated. Plugins run inside the server process with full privileges (they are
trusted code, not a sandbox: docs/plugins.md).

**Compatibility and limits.** The screen code is ES5 (checked in the tests), but the plugins have
been tested in desktop Chrome and on one Android tablet only, **not yet on TVs, BrightSign, Raspberry
Pi or Fire TV**; on weak players use the Low power or Static quality setting (the HolidayTinker demo
page is about 2.3 MB, 1.7 MB compressed, with its artwork inlined). Roku and e-paper show a still.
Screens poll for updates (every 20 s, 4 s during games, for HolidayTinker; 30 s for TimeTinker), so
guest content needs the server; the decorative scenes keep running from the last known clock. After
upgrading a plugin, re-save its widgets so players fetch the new page. Other limits: text only in
TimeTinker, no guest photo uploads in HolidayTinker, English-only plugin dashboards, copies between
the plugins are not live (use Reconcile after deletions), and the TimeTinker reveal is scheduled, not
cryptographically time-locked. Full lists: plugins/holidaytinker/docs/KNOWN-LIMITATIONS.md and
plugins/timetinker/docs/RELEASE-NOTES.md.

**Artwork and licence.** The plugins are MIT licensed like the rest of ScreenTinker and add no
new dependencies. Their bundled illustrations (HolidayTinker's cabin, stockings, lakeside tree and
observatory; TimeTinker's snow globe) are AI-generated work, cleared by the project owner for
distribution with the plugins (plugins/holidaytinker/packs/christmas/assets/PROVENANCE.md,
plugins/timetinker/docs/ASSETS.md). No audio, fonts, logos or NORAD artwork are bundled.

**Tests.** 21 plugin test files (TimeTinker unit, lifecycle, privacy, snapshot, restore and browser
tests; HolidayTinker unit, end-to-end, privacy, memories and browser tests; a cross-plugin family
lifecycle) plus festive-audio and playlist-audio tests; with plugins off, both prove there is no API,
no kiosk door and no storage. Browser tests skip themselves when Chrome is missing.

### ⚠️ Security

- **The screen list no longer hands out an embedded panel's claim secret.** `GET /api/devices` and
  `GET /api/devices/:id` returned it to every workspace member, viewers and read-only API tokens
  included. Until the panel first claimed, that value could be redeemed for the panel's device
  token. It is now withheld with the other device credentials (9bbfdc1a).

### ⚠️ Upgrade notes and behaviour changes

- **Database migrations run on start:** member groups gain a scope (`member_groups.scope_mode`,
  default "All of the workspace", so existing groups behave exactly as before) and a
  `member_group_scopes` table (#1296); screens gain a `webview2` setting, off (#1295); Android
  storage figures (#1263) and trigger and cover rows in the play log (#1278) get new columns.
- **Scale-out replicas now copy member groups,** their members and their scopes. A replica answers
  reads of a copied workspace itself, so hidden pages from 3.4.0, and the new folder and playlist
  limits, now also apply to what a replica serves (#1296).
- **Slides over the limit are refused, not cut.** A save or publish over the per-slide bounds answers
  `422 SLIDE_TOO_LARGE`, naming the slide and the counts, instead of silently dropping elements. A
  slide widget created directly through `/api/widgets` with more than 40 elements is now refused at
  the default instead of stored and cut at 40 (#1294).
- **Content approval:** `PUT /api/approvals/settings` answers `400 no_reviewer` to a save that leaves
  no reviewer while approval stays on. A member role change or removal that leaves nobody able to
  approve still succeeds, answers `approval_blocked` and is logged (#1271, c9e1cfc4).
- **`scripts/backup.sh` now fails loudly.** A failed run exits 1 (it used to exit 0), publishes
  nothing, keeps every earlier set and skips retention; an overlapping run exits 75. It reads
  `DATA_DIR`, `DB_PATH`, `UPLOADS_DIR`, `CERTS_DIR` and `JWT_SECRET` from its environment, the
  systemd unit or `server/.env`, and fails rather than back up the in-checkout copy when it cannot
  tell where the data is. Monitoring that watches its exit code may now see failures that used to be
  silent. Retention prunes only its own `remote_display-<timestamp>` copies; `upgrade.sh`'s
  pre-upgrade copies are left to you (6b14480a, 9fc1b2e2, 82aa1ca1; README, docs/operations.md).
- **Recent incidents on the device page** no longer list brief reconnects or our own restarts as
  network problems (#1266, see Changed).
- **The week-long offline queue needs the updated player** on Android, Tizen, BrightSign and the
  native Pi/Windows players; the web player updates with the server (#1269).
- **Test servers on a screentinker.com subdomain** (an `APP_URL` other than www), or any server with
  `SEO_NOINDEX` set, send `X-Robots-Tag: noindex` and withdraw the sitemap. Production, customer
  domains and self-hosted servers are unchanged (#1293).

### Added

- **Roles limited to some folders and playlists (#1192).** A member group's new "What they can
  reach" setting can be "Only these folders and playlists": its editors and viewers then see and
  change only content in the granted folders (and the folders below them) and the granted playlists.
  Everything else answers 404 as if it did not exist, through every path, their API tokens and MCP
  included, and other dashboard areas are refused (403 `scope_restricted`). In this first phase they
  cannot create, delete or assign playlists, edit smart rules, or approve, and a content change that
  would alter what a smart playlist outside their reach selects is refused. The dashboard hides the
  controls they would be refused. Workspace admins, organization owners and admins, and platform
  staff are never limited; a limited group with nothing granted reaches nothing. Existing groups stay
  on "All of the workspace" (#1296, docs/scoped-roles.md, docs/member-groups.md).
- **Zero-touch enrollment (#1194, #1297).** A workspace admin makes an enrollment key under Settings,
  Zero-touch enrollment (or `POST /api/enrollment-keys` with a full-scope token), with an optional use
  limit, expiry, default group, playlist and name pattern. A player started with the key adds itself to
  the workspace on first boot, with no pairing code: the web player at `/player#enroll=<key>`, the
  native Raspberry Pi / Debian player with `--enroll <key>` at install. The key is shown once and
  stored hashed, is revocable and rate limited, and creation, revocation, every enrollment and every
  refusal are in the activity log. Android and the packaged TV apps do not take a key yet. See
  docs/zero-touch-enrollment.md.
- **Android: see what fills a screen's disk, and keep media on a USB drive or SD card.** The Storage
  card shows what ScreenTinker's media takes and what the screen's assigned content adds up to, and
  the Health tab says when that content can never fit ("bigger than the space it can use") instead of
  only "Low disk space: 0 MB free". A new **Media storage** control (Device Info tab) moves the media to
  a USB drive or SD card; the player falls back to internal storage when the drive is missing and
  moves back when it returns. Some TVs do not let apps use USB drives: see
  docs/android-troubleshooting.md. Needs the updated Android player (#1263).
- **Opt-in WebView2 web engine for the native Windows player (new, off by default).** The Windows
  build's web engine (QtWebEngine) cannot play H.264, so YouTube live streams stay black. The player
  now says so, and the device page shows "This player's web engine cannot play H.264 video" with a
  link to the workarounds. A new per-screen switch on the device page (Windows players only; also the
  `web_engine` admin config or the `ST_WEB_ENGINE` environment variable) shows full-screen YouTube
  items, HTML bundles and web page widgets in Microsoft Edge WebView2 instead. Zones, slides, walls,
  groups and rotated screens stay in QtWebEngine, and any WebView2 failure falls back to it. This is
  early: it has not yet been proven on real Windows screens (#1295, #1281, docs/windows-webview2.md,
  docs/windows-native-player.md).
- **Larger slides on capable players.** `SLIDE_MAX_ELEMENTS` sets how much one slide holds, as one of
  three presets: 40 elements (the default, unchanged, for every player), 120 (x86 mini PCs, recent
  Android boxes, Pi 4/5) or 400 (strong players only). Text fields and media references scale with it.
  The editor reads the limit from the server, warns past 40 and stops at the real limit. Lowering the
  setting never cuts saved decks (#1294, #1277, docs/slides-editor.md).
- **Native player: log another app's window over the player.** On a price checker or kiosk, the
  store's own app can tell the native player's local control API `cover_start` and `cover_end`: the
  item underneath is closed as cut short, the covering window gets its own play row, and the loop
  moves on or replays when it lifts. Emergency alerts and full-screen trigger overlays now also close
  the item they cut into as not completed, and each trigger item gets its own play row. Proof-of-play
  reports leave covers out unless asked (`?include_covers=1`) (#1278, #1279,
  docs/play-logs-overlays.md).
- **Norwegian Bokmål** for the dashboard, weather forecasts and interactive slide navigation (#1287).
- **Playlists link to their sources.** A playlist published from Slides says so and links to its
  deck ("Go to Slides"); item rows link to the nested playlist, the original image in its library
  folder, the widget editor, and for a reused slide, that exact slide in its deck. Links respect
  hidden pages (#1288, #1290).
- **A Root folder in the Content Library** for files that are in no folder, with breadcrumbs that
  start at Root and accept drops (#1291).
- **Android: screenshots of the native 4K video plane.** With "native 4K video" on, the in-app
  screenshot showed black over the video; it now reads the frame with PixelCopy and layers it with
  what is drawn above and below. Needs the updated Android player (#1280).
- **Samsung Tizen 4.0 and older TVs report which video codecs they lack** (AV1, VP9, HEVC), so the
  H.264 copies from 3.4.0 reach them automatically (#1274).
- **Pricing and comparison pages.** `/pricing` opens with a four-way comparison of Yodeck™,
  OptiSigns™, ScreenTinker Cloud and self-hosted ScreenTinker for the number of screens you enter,
  with or without SAML SSO, monthly or annual, including any running sale exactly as checkout charges it.
  Self-hosted shows a $0 software fee apart from your own operating estimate. New `/compare/` hub
  and pages (ScreenTinker vs Anthias vs Xibo, switching from Yodeck, reusing a Yodeck Raspberry Pi,
  signage without per-screen fees), plan data from one verified source, and a new `/llms-full.txt`
  next to an updated `llms.txt` and the per-page Markdown copies. The hosted signup records where a
  new account came from (first and last referring site, landing page, UTM tags), first party only
  and nothing at all under Global Privacy Control or Do Not Track; the privacy policy says so.
  ScreenTinker trademark notices are added; Yodeck and OptiSigns are trademarks of their owners
  (#1293, docs/seo/).
- **iPhone and iPad builds to TestFlight from CI,** with cloud signing and no Mac needed, for the
  player and ScreenTinker Manager. The iOS player gets an app icon (#1270, docs/ios-testflight.md).

### Changed

- **Video-to-video transitions on the web player no longer pause.** When the next item is a video
  with a transition, the player starts loading it 3 s before the current clip ends, now also in
  zones. The gap before a crossfade drops from about 200 to 300 ms to about 50 to 80 ms full screen
  (about 80 ms in a zone). It always applies on the "Images and videos" preload setting, and on
  Standard where the device reports at least 4 GB of memory; never on Off or "Images only", nor on
  Vega, walls, group sync, SSSP or BrightSign native video. A transition can no longer switch itself off for the rest of a session after one
  early probe, and a transition that hard-cuts logs why in the device log (#1298, #1262, #1265;
  #1240, docs/player-preload.md).
- **Video walls hold together.** Web-player wall followers now lock onto the leader's
  server-disciplined clock and coast between ticks instead of chasing each relayed tick. On a 3x3
  wall the median offset from the leader fell from 37.5 ms to 4.2 ms, with 99.9% of frames within
  one frame. The clock filter also helps group sync (#1268).
- **Offline proof of play keeps about a week, not 9 hours:** 50,000 plays instead of 2,000, in a
  compact format (about 1.3 MB a week), uploaded in batches of 500, on Android, the web player,
  Tizen, BrightSign and the native players (#1269, #1252).
- **Recent incidents are real incidents.** A reconnect under 60 s is recorded quietly as "Connection
  dropped for Xs and came back", not as a router or network problem; a reconnect caused by a server
  restart or by most of the fleet dropping at once is "ScreenTinker server restart or maintenance";
  three or more short drops in 15 minutes become one "Unstable connection" incident. The device page
  counts the quiet ones on one muted line. A web player reloading no longer logs "Screen off / sleep"
  (#1266, troubleshooting guide).
- **Dependencies:** the server's minor and patch updates (AWS SDK, SimpleWebAuthn,
  express-rate-limit, jimp, minimatch, nodemailer, Stripe and others), CI actions, and helmet 8 to 9,
  a major version that needs Node 22 (the server already requires 22.14 or later) (#1259, #1260,
  #1261, #1264).
- **Docs:** Samsung Seller Office submission notes after the V2.5.1 rejection and the 3.3.2
  resubmission (#1284, tizen/STORE-SUBMISSION.md).

### Fixed

- **LG webOS video read as Blank.** LG panels play video on a hardware plane that screenshots as
  opaque black, so screen verification raised Blank incidents during every video. The player now
  sends the "cannot be captured" card there, and the server ignores a flat black frame from an LG
  web player while a video plays (#1258, docs/screen-verification.md).
- **Live data on slides no longer flashes black on video walls.** A data-source update re-rendered
  the whole slide instead of patching the changed value in place, and more than ten changed values
  always reloaded (#1267, #790).
- **Offline proof of play is no longer lost when the server does not answer.** Players cleared a sent
  batch after 4 s, reply or not; they now keep it until the server's reply names the plays it stored,
  and resend without double counting. Scale-out replicas keep a partly stored batch until the
  primary has all of it (2e19a467, 80f495d8; #1252).
- **Screens no longer lose their pairing on a slow reconnect.** The web, Android and native players
  treated the server's "register first, keep your identity" answer as a refusal and unpaired, and
  every player sent live plays before it was registered, which the server refuses. Tizen TVs now
  reconnect after the server closes the socket, with backoff, but not after a definite refusal
  (29badc10, 0834d54f, 31fabaec, 067cdcb6, df7bf00d).
- **Scale-out replicas:** a stalled primary no longer makes a replica tell screens "Invalid device
  token", and native players behind a replica cache media again (the proxied responses lost their
  Content-Length) (f767a9d8, 88e87194, 80f495d8, docs/scale-out.md).
- **`scripts/upgrade.sh` puts the previous release and its dependencies back** when the install fails
  part way (a registry timeout used to leave a server that could not start), restores a saved
  dependency tree only for the attempt that saved it, and never saves a killed attempt's half tree as
  the previous one (e1960f48, 99975542, ed8bb4a0, docs/operations.md).
- **`scripts/backup.sh`** no longer deletes the first of two runs in the same minute, backs up the
  server's real data when `DATA_DIR` is elsewhere, reads quoted systemd values, and prunes correctly
  with a space in `BACKUP_DIR` (6b14480a, 9fc1b2e2, 82aa1ca1).
- **Content approval with nobody to approve:** the last reviewer can no longer be removed in the
  approval settings while approval is on, and when a member change leaves nobody able to approve,
  the approval card, the Members page and an admin banner say so, and a publish waiting on review
  explains what unblocks it (#1271, c9e1cfc4, b44ecb4a, docs/approvals-and-history.md).
- **Uploads stay in the workspace they started in,** even if another tab switches workspace part way
  through (832ac0b3).
- **Wall, group and zone timing recover at the next heartbeat after the box's clock steps** (NTP, or
  a board without a real-time clock), as in 3.4.0 (8fd7b15c).
- **Samsung Tizen 4.0:** media caching works on Chromium 56 TVs (with the CORS range headers it
  needs), full-screen video plays through AVPlay with a fallback, and group sync no longer stutters
  (#1272, #1273).
- **The slide widget editor's title** read "Edit widget.type.slide.name" (#1289).

### Known open

- #1240: the issue stays open until the reporter's platform and version are known.
- #1281: WebView2 does not cover a YouTube live stream embedded inside an HTML bundle shown in a zone
  or slide, and has not yet been proven on real Windows screens.

## 3.4.0

3.4.0 is a security release and the biggest round of fixes so far: **more than 200 bugs** found
and fixed in nine rounds of QA (a fresh self-hosted install clicked through as a first-time user,
every documented API operation, the LG and Samsung TV emulators and real players, and scenario days
for a school, a hospital and a university), plus a full security review. It also adds member
groups, interactive slides, a layout per screen shape, H.264 copies for screens without newer
decoders, and ScreenTinker Manager for iPhone and iPad.

Thanks to **@Paradoxx1973** for reporting the pairing-code vulnerability (GHSA-45r9-7j76-h8g4),
**@Omniflux** for the image-as-video follow-ups (#1169) and for the reports behind the
device page, updater, systemd and button fixes (#1165-#1171, #1179); **@der8en** for asking for a
layout per screen shape (#1093); **@gelir95** for the custom roles request (#1153); **@asvision4it**
for the reTerminal E1002 report (#1144); **@teo-mobilni** for asking to snooze device health
findings (#1173); **@lpfxh** for the Android 9 box that could not play AV1 (#1174); and **@pgkmop**
for the Tizen grey dot report (#1253). ESP32 firmware 1.6.1 is @renebohne's (#1193).

### ⚠️ Security

Upgrade, especially on hosted, multi-tenant or internet-facing installs. Found in an internal
security review unless noted.

- **A screen could put markup into the dashboard through its pairing code** (GHSA-45r9-7j76-h8g4,
  reported by @Paradoxx1973).
  Pairing codes are now exactly six digits everywhere (device register, mesh provisioning,
  `POST /provision/pair`), a migration clears stored codes that are not, and every device-reported
  value the screen card and device page print is escaped. Pairing codes are no longer logged (#1196).
- **Stored markup on the dashboard:** schedule colours and the embedded panel's address are
  validated and escaped, and the dashboard CSP now blocks inline event handlers
  (`script-src-attr 'none'`; all 50 inline handlers were replaced) (#1200).
- **The first account on a fresh self-hosted server** needs a one-time setup code printed in the
  server log, so nobody who reaches a new install first can take it over (#1203).
- **Authentication:** a self-registered account no longer counts as having proven its address for
  invites; setting up two-factor needs the current password; wrong codes when disabling 2FA count
  toward the lockout; SSO unlink needs a recent sign-in; login timing no longer reveals whether an
  account exists; platform role changes are logged (#1203).
- **Access:** view-only and hidden areas could be bypassed by naming another workspace in
  `X-Workspace-Id`; restrictions now follow the item's own workspace. API tokens follow the member
  groups of the person who minted them. Slide decks respect playlist admin locks. Status import
  checks the storage quota and compression ratio (#1204).
- **Dashboard updater:** the backup, history line and rollback restore ran as root on files the app
  user can write; they now run as the app user (#1197).
- **Server-side rendering** goes through an in-process egress proxy that resolves and checks every
  connection, closing a DNS-rebinding gap in the SSRF guard (#1198).
- **Docker images run as an unprivileged user** (uid 1001), with volume ownership repaired on start
  (#1199).
- **Mesh and devices:** a child node cannot report as another node, embedded pairing is rate
  limited, `group:sync` is relayed only from the group leader, device commands over the dashboard
  socket are logged, and a workspace admin's mesh uplink goes through the SSRF guard (#1201).

### ⚠️ Upgrade notes and behaviour changes

- **Self-hosted first run:** the setup form asks for the setup code from the server log
  (`journalctl -u screentinker` or `docker compose logs`). `ST_SETUP_CODE` presets it. Servers that
  already have accounts, and hosted servers, are unaffected.
- **Docker:** the first start re-owns the data volume once. A CIFS/SMB share mounted with
  `uid=0,gid=0` (the old documented example) must be mounted with `uid=1001,gid=1001`
  (docs/onprem-smb-share.md).
- **Dashboard plugin pages that use inline `onclick=` handlers stop working** (none exist in the
  repo); use event listeners.
- **API tokens** now follow their minter's member-group restrictions: 403 `area_read_only` on writes
  to a view-only area, 404 in a hidden one.
- **Backups** are written as the app user, so the backups directory must be writable by it (the
  default is).
- **API:** bad input that used to answer 500 now answers 400 with a `field` where known. Schedule
  colours must be `#rgb`/`#rrggbb`, recurrence must be in the documented subset, and an explicit IANA
  `timezone` on a schedule is now honoured. Deleting a playlist a schedule uses answers 409
  `SCHEDULE_IN_USE`.
- On a server **without email**, a self-registered user sees pending invites only through the
  invite link.

### Added

- **ScreenTinker Manager for iPhone and iPad (beta)**, `ios-manager/`: the Simple view, saved
  servers, single sign-on, uploads from Photos (Share Extension) and Share my screen (ReplayKit +
  WebRTC). Built and unit-tested in CI; not yet on a real device (#1255, docs/ios-manager.md).
- **Member groups** (#1180, #1189): hide dashboard pages (plugin pages included) for chosen members
  or everyone, or make an area view only. Presets for a content editor and a viewer.
- **Interactive slides** (#1183, #1186): tap to open a web page, show another slide or go back, and
  a slide that waits while someone uses it (on players with interactive webpage support).
- **A layout per screen shape** (#1190): one deck carries extra shapes, such as 9:16 next to 16:9,
  that move and resize elements while sharing the content.
- **H.264 copies of AV1, VP9 and HEVC videos** for screens without that decoder, per screen or
  automatically (#1191).
- **Snooze and formal risk acceptance** of OS update security findings (#1175).
- **Device page:** an Android app that is behind, and an APK update that cannot install because of
  a different signing key (#1177). The sidebar Update badge opens the System page (#1176).
- **Zones:** a single-layout campaign reaches older players as a plain layout with each zone's
  playlist; Simple view Replace changes only the main zone (#1182).
- **Every dashboard string in all 12 languages** (machine-assisted; native review welcome, and
  needed for Hindi) (#1184).
- **ESP32 / reTerminal firmware 1.6.1** in the /flash installer and for OTA (#1193).
- **Onboarding:** a fresh self-hosted server goes straight to setup, and "Open the web player" pairs
  the new tab by itself (#1206). The dashboard uses its own dialogs instead of browser prompts
  (#1211).
- **The API reference covers every token route**, checked against a running server (#1195, #1202).

### Fixed

More than 200 bugs, each described in its pull request:

- **Players and TVs:** video-to-video changes keep the next clip moving with no added black, on the
  web player, Android and Tizen (#1245, #1246, #1249; #1240); Samsung TVs keep showing their pairing
  code after a restart before pairing (#1217); the Tizen grey dot that pushed cached video down
  (#1254); video stall watchdog, clock locale, Tizen layout and alert banner (#1210); one zone timing
  on every player and a native zone watchdog (#1181); Android pairing and layouts, web player zones,
  ESP32 claim, native offline slides (#1223); TV preview names, locale and log repeats (#1224); no
  false Blank for Android's native video plane (#1178); image-as-video follow-ups (#1169).
- **Proof of play:** campaign and zone rows close, a play that straddles a reconnect is kept, an old
  pairing's offline backlog is not uploaded to a new one, a swept play is corrected by a late
  backfill, alert report lines (#1235, #1239, #1243, #1251).
- **Schedules and reports:** time zones, DST, group sync and report bucketing (#1208, #1213); the
  schedule dialog closes on Escape (#1219); experiments that end during a draft (#1215).
- **Import and export:** video walls, published playlists, zone items, data sources, slide decks and
  sign translations round-trip (#1218, #1222, #1229, #1234, #1237, #1238).
- **Dashboard:** viewer controls, dialog dismissal, activity log and phone editors (#1216); one style
  for disabled buttons (#1185); the System page no longer sticks on "Checking..." (#1163); QA pass
  4 to 9 dashboard findings (#1226, #1227, #1231, #1233, #1242, #1248).
- **Accounts and access:** member groups on Zapier and agency tokens, org roles, deleted screens
  (#1207); organization token view, restored and replaced screens (#1238).
- **Automation:** hooks, triggers, tokens, Zapier, data sources, mesh uplink and CAP timing (#1209,
  #1212, #1215).
- **API:** a sweep of 252 documented operations; bad input answers 400 instead of 500 (#1225, #1247).
- **Install and operations:** one systemd unit for every install path (#1187); Update Now also
  updates the player packages (#1188); backup download, env flags, setup lockout, recovery token,
  entrypoint ownership, boot log (#1214); mesh write, uploads, site cache, plugins, backups (#1220);
  a duplicate import that stopped the server starting (#1205).
- **Scenario days** (school, hospital, university) and the first-time-user journey (#1221, #1234,
  #1244, #1250).

### Known open

- #1240: Android layout zones still wipe into the incoming clip's first frame, and the live Tizen
  wipe needs a check on a real panel.
- #1252: the offline proof-of-play queue holds about 9 hours of plays.

## 3.3.2

3.3.2 is a security release: it moves the server to **Node.js 22.24.0**, and rolls in the fixes merged
since 3.3.1.

Thanks to **@debeeldbrekers** for building the next HTML bundle ahead on Android (#1143),
**@Xeltic69** for fixing menu board prices from a sheet (#1154), and **@AndyN7** for the detailed
report behind the screen share fix (#1151).

### ⚠️ Security

- **Node.js 22.24.0** (#1160), the December 2026 Node security release: 4 High and 10 Medium CVEs,
  mostly in TLS and HTTP/2 (CVE-2026-143941, CVE-2026-143942, CVE-2026-143943, CVE-2026-143948).
  The Docker images and the Windows server bundle both ship it. **If you installed ScreenTinker
  without Docker, upgrade Node itself too** (`sudo apt-get install --only-upgrade nodejs`) and
  restart. The Windows bundle had also stayed on 22.23.4; a new CI check now fails when it and the
  Docker image name different Node versions, and Dependabot no longer holds Node images back.
- **puppeteer-core 26** (#1156) for the stream renderer and page rendering. Checked live: the
  broadcast stream-out tab capture works as before (Chromium; branded Google Chrome ignores
  `--load-extension`).

### Added (self-hosting)

- **The release Docker image now serves the players out of the box.** A fresh Docker install used
  to answer `/download/apk` with "APK Not Available ... mount a built APK at
  /data/ScreenTinker.apk", because CI publishes the image before the APK is signed. The release
  step that signs the APK now adds the signed `ScreenTinker.apk`, the Tizen `.wgt` and both LG
  webOS `.ipk` builds to the published image (amd64 and arm64, same tags), in
  `/app/player-dist`. A file you mount at `/data/<name>` still wins, and git + systemd installs
  are unchanged. See [docs/docker.md](docs/docker.md#5-serving-the-android-apk-and-the-other-players).

### Added: players

- **Android builds the next HTML bundle ahead** on "Images and videos" preload (#1143,
  @debeeldbrekers), so a bundle item changes as quickly as an image does.

### Fixed

- **A screen switched off for the evening no longer halts a player rollout** (#1146).
- **Scheduled wake turns the screen on again on Android 14 Google TV** (#1147). The player now
  starts its activity at the "on" edge (the turn-screen-on flag did nothing on a stopped one),
  comes back in front of the Google TV launcher, reports a wake that failed, and shows Low Power
  Standby as a health warning.
- **A browser screen share is capped at 1920x1080** (#1151, #1152), the limit of most TV hardware
  decoders; uncapped captures left Android TVs on "Connecting".
- **Images uploaded after Slides was opened show in the pickers** (#1148, #1149).
- **Menu board prices from a sheet stay under their size labels** (#1154, @Xeltic69).
- **Reconnecting screens are not reported offline during a mass reconnect or a restart** (#1139).
- **An old subscription winding down can no longer overwrite the plan just bought** (#1140).
- **The homepage hero is no longer cut off on Windows laptops** and short windows fit it (#1137).

### Performance

- **Each SQL statement is compiled once** (#1138): reconnect storms are about twice as fast.

### Maintenance

- `finalize-release.sh` reads the keystore passwords from `~/.config/screentinker/release.env`
  (#1135). Busy-runner fixes for three browser tests (#1136) and the calendar test at midnight UTC
  (#1158). Dependency updates (#1155, #1157).

## 3.3.1

3.3.1 rolls in everything merged since 3.3.0.

Thanks to **@Thieme-GmbH**, who authored 8 of the 33 pull requests in this release (per-display
preview, remote and terminal switches, video posters in slides, preloading the next item, H.264
slide videos on the Windows player, folder browsing in the slide media pickers, previews behind a
login proxy, the complete German translation and its docs) and reported the issues behind more
(#1065, #1104, #1106, #1107, #1114). **@MashaWaleed** for preconfiguring an Android screen's
server with `st-config.json` (#1116, #1118), **@be090129** for screenshots with a scoped API token
(#1103) and the switch that hides the pairing QR code (#1131), **@ofri-peretz** for fixing a
server crash on an unreadable export archive (#1127), **@Semetra22** for asking for a playlist per
zone on individual screens (#1094) and **@der8en** for asking for deck duplication (#1093).

### ⚠️ Security

Found in internal reviews unless noted.

- **Turning on automatic OS installs needs a `full` API token** (#1121). A `write` token could
  switch a Pi to install OS updates as root. Setting the OS update policy through the API now needs
  the `full` scope, as in the dashboard (admins only, #1110).
- **The dashboard's preview bridge answers only the page it loaded** (#1106, #1117). A widget frame
  that navigated to another site could still ask the dashboard for slide media. Each preview load now
  carries its own random key. Reported by @Thieme-GmbH.
- **An export archive that cannot be read answers 500 instead of crashing the server** (#1127,
  @ofri-peretz). The trust-center archive download had no error handler on its file stream.
- **minimatch 11.0.11** for a Dependabot advisory (#1133).

### ⚠️ Behaviour changes

- **AI: a slow model is waited for** (#1124). The planned layout used to be dropped for the old
  single prompt after 60 s (plan) or 90 s (fill). Generation runs in the background, so it now waits
  up to 3 minutes for the plan and 4 for the fill; a timed-out plan for a recognised sign type uses
  its starter grid, anything else ends with "took too long". **AI model speed** still scales it.
- **AI: Generate layers lays out scoreboards, menus, schedules and stats boards like Generate
  slide** (#1124), over one generated background, with every value its own editable text and no
  cut-outs. Poster prompts are unchanged. The **Generate** button is now **Generate slide**.
- **The automatic OS update policy is admin-only** (#1110), and a reboot never lands in the middle
  of an OS install. A screen follows its own policy, then its group's, then the new workspace
  default, then "notify only" at 03:00 (#1129). An editor may still switch to "notify only", and
  may switch to "follow the group" when what it would follow does not install anything (#1133).
- **`DISABLE_HOMEPAGE` also covers `/landing.html` and `/pricing.html`** (#1133). They used to
  serve the marketing pages even with the homepage off; they now redirect to `/app` like `/` and
  `/pricing`.
- **The audience "People in view" card reads "People who came by"** (#1129): it counts people who
  came into view and left during the period.

### Added: screens and players

- **A playlist for one zone of a screen or group** (#1094, #1122). A screen or a group can play its
  own playlist in one zone of a shared layout, while the other zones stay shared. Device page
  **Zones** card, group **Zones** button, REST (`/api/devices/:id/zone-overrides`,
  `/api/groups/:id/zone-overrides`), OpenAPI and MCP tools. A playlist used as an override cannot
  be deleted (409 `ZONE_OVERRIDE_IN_USE`). Campaign steps that keep the same layout no longer
  restart every zone at its first item (web and Android).
- **Campaigns on more players** (#1123): the Pi, Windows and macOS player, Tizen, and webOS 5 and
  newer. webOS 4 keeps playing the fallback playlist.
- **Device health and OS updates on the Pi** (#1100, #1110): pending updates (security first),
  reboot needed, under-voltage, disk and heat on a health card, and a per-screen or per-group policy
  (notify only, security updates, all updates) at a maintenance time. **Windows and Android** report
  their health too, without installing anything (#1113).
- **An OS updates page** (Insights > OS updates, #1129): every Pi screen with its pending and
  security updates, reboot needed, last result and where its policy comes from, with Check now,
  Install security and Install all per screen or in bulk. A **workspace default** policy and an
  **OS updates** button per group on the Screens page. API: `GET /api/os-updates`,
  `PUT /api/os-updates/workspace` (dashboard sessions only).
- **`ST_HIDE_PAIRING_QR`** hides the QR code next to a screen's pairing code, for screens waiting to
  be paired in public view (#1131, @be090129). The 6-digit code still shows; no player update
  needed.
- **Preload the next item**, a per-display setting (#1109, @Thieme-GmbH): off, images only, or
  images and videos, so the change to the next item is instant.
- **Per-display preview mode, remote and terminal switches** (#1101, @Thieme-GmbH), for screens on
  slow or metered connections.
- **Android: preconfigure the server URL with `st-config.json`** over ADB (#1116, #1118,
  @MashaWaleed). Steps for Android 11 and newer are in docs/device-owner-provisioning.md (#1119).
- **Screenshots with a scoped API token** (`GET /api/devices/:id/screenshot`, `read` scope or
  higher) (#1103, @be090129).

### Added: slides and content

- **Element groups in the slide editor** (#1125). Ctrl/Cmd+G groups, Ctrl/Cmd+Shift+G ungroups; a
  click selects the whole group and Alt+click one member. AI slides come back grouped by region.
- **Duplicate a slide deck** from its card (#1093, #1132), for example to lay a 16:9 deck out
  again for portrait screens. The copy keeps every slide but is not linked to a widget.
  `POST /api/slide-decks/:id/duplicate`.
- **Text bound to a data field with no value shows a `{field}` placeholder in the editor** (#1128,
  #1132), dimmed and underlined, instead of painting nothing. Screens are unchanged.
- **Widget preview in portrait** (#1126, #1132): Landscape and Portrait buttons in the preview, so
  a menu board can be checked at the shape it will play.
- **A slide video's first frame shows as its poster** while the video loads (#1102, @Thieme-GmbH).
- **The slide media pickers browse by Content folder** (#1074, @Thieme-GmbH).
- **AI: portrait layouts** (#1124). On a portrait slide a scoreboard stacks home above away, and
  menus, stats boards, countdowns and promotions have their own portrait grids.
- **German dashboard: the 4,380 missing strings are translated** (#1114, #1115, @Thieme-GmbH).

### Fixed

- **H.264 videos in slides play on the Windows player**, through a WebM copy made by the TV-friendly
  video copies job (#1104, #1105, @Thieme-GmbH).
- **Previews behind a login proxy** are filled in (photos, clips, feeds, live data) (#1065, #1067,
  #1108, @Thieme-GmbH).
- **A desktop-mode Pi player restarts itself into an upgraded package** instead of reinstalling the
  same version every 30 minutes (#1099).
- **Android OTA:** one update check at a time, so "Force update" no longer reports a good server as
  stale (#1098).
- **RTSPS live video:** the relay no longer hangs on a TLS 1.3 camera's session tickets (#1111).
- **Billing:** a checkout that would cover no screens is refused, and a person who can buy for
  several organizations is asked which one (#1095, #1096, #1097).
- **Slide media asks are queued** when a preview frame's bridge slots are busy, instead of being
  dropped (#1107, #1117).
- **AI layouts:** score digits are measured at the real font width so a score never wraps, a row of
  panels is made symmetric, and a scoreboard keeps all ten panels (#1124).
- **An encoded URL such as `/pric%69ng.html` no longer serves the pricing page with its plan
  figures unfilled** (#1133).

### Website

- **Homepage and pricing redesign** (#1130). Plan figures come from the plans table, so a plan
  edited in the Platform admin updates the pages; a sale banner while a promotion runs; an
  enterprise inquiry form; links to all 13 platform guides; a FAQ; share cards and structured data.
  Self-hosted servers that set `DISABLE_HOMEPAGE` never show these pages.

### Database

Migrations run on first start. New tables: `zone_overrides` (with delete triggers on devices,
groups, playlists and layout zones) and `content_video_posters`. New columns on `devices`
(`os_health`, `os_health_at`, `os_update_policy`, `os_update_time`, `os_update_last_date`,
`preload_mode`, `preload_effective`, `preview_mode`, `remote_enabled`, `terminal_enabled`) and
`device_groups` and `workspaces` (`os_update_policy`, `os_update_time`). `content_video_variants` is rebuilt once to
allow the WebM copy. At start, posters are made in the background for existing videos.

### Upgrade notes

- **If you applied a fix between releases** (docs/operations.md), put those files back
  (`git checkout -- <files>`) before upgrading: the upgrade needs a clean tree.
- **API clients that set the OS update policy** need a token with the `full` scope.
- **Windows players with H.264 slide videos:** the WebM copies come from the TV-friendly video copies
  job (on by default; Platform > System). If you switched it off, those videos still will not play
  there.

## 3.3.0

3.3.0 rolls in everything merged since 3.2.6 (there was no 3.2.7 release).

Thanks to **@Thieme-GmbH**, who authored 15 of the pull requests in this release (slides offline on
Android and the native and web players, gradient panels, slide deck folders, exit animations,
element conditions, offline templates, the schedule time zone setting, the engine.io security
update, data conditions on layout steps, translations and more) and reported many of the issues
behind the rest (#939, #940, #948, #969, #971, #972, #977, #1068, #1069, #1072, #1075).
**@MashaWaleed** for the schedule dialog pickers (#934) and the proposal and design for plugin
sidebar pages (#945), **@Omniflux** for converting 4K images to video on Android (#904) and for
asking for QR code pairing, Identify, account email change, an easier server change on Android and
copying a screen's configuration (#962, #963, #964, #965, #980), **@lucianocosta** for the
organization picker fix (#933) and `RSS_MAX_BYTES` (#1079), **@BroneCk** for Polish and the upload
rate limit settings (#943), **@YanCoresun** for Russian (#944), **@lvh-oloRotonde** for asking for
the single sign-on button, organization rename and organization admins (#950, #951, #970),
**@bold-media-group** for the account deletion incident report (#946, #947), **@Buster14** for two
Windows players on one PC (#927) and **@Jack-Tieva** for reporting and confirming the Power BI fix
(#931). The home kit (family apps, calendar, Immich, Home Assistant, On this day, attract loop,
Kitchen wall) is inspired by NetworkChuck's [The Burrow](https://github.com/theNetworkChuck/the-burrow)
(MIT); it is a reimplementation and no code was copied.

### ⚠️ Security

Found in internal reviews unless noted. Upgrade, especially on hosted or multi-tenant installs.

- **engine.io 6.6.13** (GHSA-v775-f652-7rv6, a denial of service), contributed by @Thieme-GmbH
  (#974).
- **Deleting a slide deck "with published widgets" could delete another tenant's slide widget**
  that was in no playlist, by writing its id into the deck. The delete now uses the server's own
  record of what the deck published, pinned to the deck's workspace (#1041).
- **Kiosk pages across tenants** (#1043). Another workspace could frame a kiosk page and then block
  its delete, have its own widget deleted with it, or receive its save pushes. A page now only
  counts widgets in its own workspace.
- **Approval bypass** (#1037). In a workspace that requires approval, releasing a parent playlist
  carried a nested playlist's or campaign zone's unreviewed draft to screens, and automatic
  republishes (expiry, smart refresh, a child's release) and folder syncs could do the same. They
  now build from the last released state.
- **AI keys follow their host** (#1060). A saved AI key was sent to any address typed into the
  model list, and stayed attached when the endpoint was changed to another host. A saved key is now
  sent only to the origin it was saved for. See Behaviour changes.
- **go2rtc's API was left open by our docs** (#1057). They said to set `api: token:` in go2rtc.yaml,
  which go2rtc ignores. See Upgrade notes.
- **Ids in other workspaces answer 404, like unknown ids** (#1034, #1040, #1055). Widgets, content,
  playlists, assignments, slide decks, screens, groups, layouts, schedules, video walls, kiosk pages
  and the public content routes used to answer 403 (and some described the row), which told any
  account which ids exist in other tenants.
- **`/sso/start` refuses a client IP after 10 misses in a minute**, the same budget as `/sso/discover`,
  so it can no longer be used to list which domains use single sign-on (#955).
- **Privacy: deleting an account masks the person's email address** (for example `p***@example.com`)
  in the activity log, version history and SCIM log that outlive it (#1042).
- **Privacy: a removal from an organization follows the email address** (#1039). Someone an admin
  removed cannot rejoin through single sign-on by deleting their account and signing up again, until
  they are invited. Stored only as a hash.

### ⚠️ Behaviour changes

- **Hosted screens over the Free limit (or after a lapsed trial) really stop** (#991). Android kept
  playing behind the paused card, and other players replayed their cached playlist after a reboot.
  Every player now holds the paused card until the account is back within its limit. Older Android
  builds get a server-made "paused" page instead of their playlist and may download their media
  again afterwards. A suspended screen that is offline stays paused until it reconnects. Self-hosted
  servers never suspend a screen.
- **AI setup moved to Settings > AI** (#1062). The old AI settings dialog in the Designer and Slides
  now opens Settings > AI.
- **An AI image endpoint on a different host needs its own image key** (#1060). A blank image key
  reuses the text key only when the image endpoint is on the same origin as the text endpoint.
  Workspaces that relied on the text key reaching another image host must enter an image key.
  Changing an endpoint to another host without typing a key clears the saved key (Save warns); the
  same applies to the speech-to-text key.
- **Lettering in the slide editor needs your own AI image endpoint** (#1081). Without one the tool
  is shown disabled with a note pointing to Settings > AI. Hosted image credits alone do not enable
  it. A lettering element with no artwork now shows its words as text on screens instead of an empty
  box.
- **Deleting a playlist that a kiosk uses as its attract loop is refused** with 409
  `ATTRACT_PLAYLIST_IN_USE`, naming the kiosk widget (#1083).
- **Family apps data is not in the organization export** (#1082). Use **Family wall setup >
  Download family data** instead.
- **Approval workspaces:** "On this day" playlists change daily without a new review, within the
  pool of photos the reviewer approved; new photos joining the pool wait for review (#1036). Pictures
  a data source manages update on screens without review, like the text bound next to them (#1028).
  Expired content now also leaves playlists that are waiting for review (#1037).
- **Instance sign-in can join the organization that verified the domain** (#1035), but only when the
  organization ticks it (off by default) and the provider qualifies: Google only for a Workspace
  account on that domain, Microsoft never, generic OIDC only with `OIDC_<SLUG>_DOMAIN_JOIN=true`.
- **Deleting a user who solely owns organizations** now lists them and needs a confirmation
  (`409 DELETES_ORGANIZATIONS` without it), and their history is cleared in batches first instead of
  in one long transaction (#953).
- **Live video with go2rtc:** `GO2RTC_API_TOKEN` on its own is no longer sent (it never protected
  anything) and the server warns at start-up when go2rtc answers without credentials (#1057).
- **Cloud folders honour their sync interval.** Since 2.5.0 every SharePoint/OneDrive and Google
  Drive folder synced every 60 s regardless of its setting (#983).
- **Images: jimp 2** (#1058). JPEG thumbnails are about half the size at the same quality, photos
  with an embedded colour profile (for example Display P3) now show the right colours, and resized
  semi-transparent images get cleaner edges. Device frames made from JPEGs differ by a few levels.
- **Invalid stored schedule time zones are reset** to automatic on first start (#973).
- **The calendar uses 24-hour labels** for Danish, Dutch, German, Polish and other 24-hour languages
  (#943).
- **Translations:** Danish, Spanish, Polish, Portuguese, Russian and Simplified Chinese cover the
  whole dashboard. German, French, Hindi, Italian, Japanese and Dutch are partial (about 3,100 to
  5,600 strings show in English) (#1075, #1030, #1032).

### Added: sign-in and organizations

- **Sign in with Active Directory / LDAP** (#993, #1084). Settings > Single sign-on > Add provider >
  Active Directory / LDAP: server URL (TLS required: `ldaps://` or StartTLS), optional CA
  certificate, a read-only service account, search base and filter, optional admission group, and a
  lockout that trips before the directory's own. People type their work address and directory
  password on the normal login page. **Test connection** checks the setup without checking anyone's
  password. Mainly for self-hosted and air-gapped installs; a directory on your LAN must be allowed
  with `OUTBOUND_ALLOW_HOSTS`. See docs/sso-setup.md.
- **A "Sign in with single sign-on (SSO)" button** on the login page when any organization on the
  server has SSO with a verified domain (#950, #955).
- **Organization admins can change a person's organization role** (member or admin) and remove
  people (#970, #987). Their screens and content pass to the owner, as when someone leaves.
- **Rename an organization** in Settings > Your organizations (#951, #954).
- **All organizations overview** (#985): every organization, workspace and screen with online and
  offline counts, for people who run several businesses on one server. An organization is one
  business.
- **Change your account's email address** in Settings > Account, confirmed from the new address,
  with a notice to the old one (#965, #968). Organization admins can change only SSO-owned addresses
  on verified domains.
- **The workspace picker asks for the organization** when you admin more than one (#933, by
  @lucianocosta).

### Added: AI

- **Settings > AI** (#1060, #1062, #1063): pick a provider (OpenAI, Azure OpenAI, Google Gemini,
  OpenRouter, xAI, Anthropic, Ollama, LM Studio, other OpenAI-compatible), paste one key, and the
  page fills the address, lists the provider's models by kind (text, image, speech), picks sensible
  ones and runs a **Test** call. Save warns about common mistakes (a chat website instead of the
  API, a missing `/v1`, an image model in the text field). A **Which AI should I use?** guide compares
  providers. See docs/ai-providers.md.
- **Better AI layouts** (#1076). The AI now plans a sign region by region and the server computes the
  layout, so scoreboards, menus and timetables come out as usable fields instead of one crammed line.
  An optional second "review" pass is off by default.
- **AI model speed** (#1077): Normal, Slow (2x) or Very slow (4x) timeouts for local models on a CPU.
  On self-hosted servers long local calls are no longer cut off at 5 minutes.
- **AI generation runs in the background with a live build** (#1078). Long generations no longer
  fail behind a proxy's 100-second limit; you watch the slide build layer by layer and can cancel.
- **Newer OpenAI models work** (#1059): chat models that refuse a temperature, and `gpt-image-*`
  image models. Failed upstream calls are logged with the key scrubbed (no bodies for private AI).

### Added: home kit and plugins

- **Family apps plugin pack** (#1010, #1082): chores with reward coins (parents approve rewards), a
  grocery list and dinner planner, and a notes board, with a touch wall page for the kitchen screen
  and `{{ds:...}}` fields for slides. Off unless `PLUGINS_ENABLED=true` and a platform admin enables
  it. Its data lives in `PLUGIN_DATA_DIR`.
- **Plugins can add pages to the dashboard sidebar** (#945, #1011, design by @MashaWaleed), and new
  plugin APIs: a data folder, a fenced kiosk door, a `workspace.deleted` hook and shutdown hooks. See
  docs/plugins.md.
- **Calendar widget** (#1002, #1022): today and the next 1 to 7 days from one or more iCal
  calendars, with countdowns. The calendar address never reaches a screen.
- **Immich album sync** (#1003, #1018, #1026): an Immich album syncs into the library like a
  SharePoint or Drive folder. HEIC photos arrive as JPEG. For 4K screens turn on Immich's "Full-size
  image" setting (docs/immich.md).
- **"On this day" smart playlist rule** (#1004, #1021): photos and videos taken (or uploaded) on
  today's date in earlier years. Capture dates are read from EXIF and video metadata; existing
  photos are read once in the background after the upgrade.
- **Home Assistant data source**, read-only (#1005, #1017, #1027): up to 40 entities' states as
  slide and widget fields, one request per listed entity, never a service call.
- **Idle attract loop for interactive kiosks** (#1006, #1083): after N minutes without a touch the
  screen loops a playlist, with optional quiet hours; the first touch returns to the kiosk home and
  never presses the button under the finger. Web player (and webOS, Vega, BrightSign, SSSP3), Android
  and the native players. Tizen, Roku and embedded ignore it.
- **Kitchen wall template pack** (#1009, #1020): Today, Photo memories, Dinners and notes, Night mode,
  and a Home & Family filter in the templates gallery.
- **Trusted networks (LAN fence)** (#1007, #1023): optionally accept login-free writes (triggers,
  inbound hooks, room displays, staff links, optionally visitor pages) only from your networks. Per
  workspace in Settings > Trusted networks, and per self-hosted server with `LAN_FENCE`. Off by
  default. See docs/lan-fence.md.
- **AGENTS.md and an AI prompt pack** for building plugins, templates, slides and data sources with a
  coding assistant (#1008, #1014).

### Added: slides and content

- **Slides keep playing offline**: the slide page, fonts and media are held on Android (#939, #952),
  the native and web players (#975, #969, #972) and Tizen (#992). Android plays a slide's photos and
  clips from the content cache (#948, #949).
- **Show or hide a slide element by a condition** (#1066): a data field, a time, weekdays, or a
  weekday named in a field, in the screen's time zone.
- **Data conditions gate layout steps**, and Android honours them in zones and campaigns (#977,
  #1064).
- **Images from a data source** (#940, #1000, #1028, #1029): a slide photo, lettering or background
  can come from a data source field. The server downloads it into the library, so screens cache it
  offline.
- **Exit animations** for slide elements, timed from the end of the item (#976).
- **Gradient fill for panels** (#956, #957), **folders for slide decks** (#958, #959) and a
  **transparent slide background** for overlay banners (#986).
- **Self-contained templates play offline** on Android, native and web (#981).
- **Server folder sync** (#979): a folder on the server's disk, typically a mounted SMB share, syncs
  into the library, optionally one playlist per subfolder. On-prem, single-organization servers
  only (`SERVER_FOLDER_ROOTS`). See docs/onprem-smb-share.md. SharePoint and Drive syncs now log each
  file in the activity log.
- **HEIC uploads warn** that most screens cannot play them (only Android 9 and later can) (#1031).
- **The slide editor, widget image picker and Servers page list the whole library**, not only the
  newest 100 or 500 files (#1068, #1070).

### Added: screens and players

- **Hide dashboard pages** with `ST_HIDE_MIXER`, `ST_HIDE_WALLS`, `ST_HIDE_QUEUE`,
  `ST_HIDE_CURBSIDE`, `ST_HIDE_KIOSK` and `ST_HIDE_QR_CODES` (#1069, #1080). Nothing is deleted;
  screens keep playing what they have.
- **Connect a screen by scanning its QR code** (#962, #988). The pairing screen shows a QR next to the
  code; nothing pairs until you confirm.
- **Identify screens** (#964, #967): a screen shows its name and a QR to its page for a few seconds.
  Web, Android and native players.
- **Copy or swap a screen's configuration** (#980, #989), for screens that come back from repairs in
  the wrong places.
- **Schedule time zone** on the screen page: see and set the zone schedules use (#971, #973).
- **Windows: two independent players on one PC**, each pinned to its monitor (#927, #928, #937,
  #938), and the native player names a broken `config.json` (#930).
- **Android: convert 4K images to video** so they show through the hardware video plane at full
  resolution, with the native 4K video option (#904, by @Omniflux). A brief black flash between two
  such items is a known issue.
- **Android: changing the server on the device saves the new address first** (#963, #966).
- **Schedule dialog: browse screens by group, and playlists and content by folder** (#934, by
  @MashaWaleed).
- **Russian** (#944, by @YanCoresun) and **Polish** (#943, by @BroneCk) dashboard translations.

### Fixed

- **Server freezes**: freshness reports run on a worker thread (#941), and a 10-minute freeze from
  the energy sampler is gone (#942).
- **Power BI dashboards showed "This content isn't available"** (#931, #932). Every widget page
  reloads once after the upgrade.
- **Workspace and organization imports relink kiosk widgets** to the imported kiosk pages and keep
  platform template links (#1045, #1046).
- **A cloud folder write error no longer crashes the server** (#983).
- **The node:sqlite driver** waits up to 5 s on a locked database, like better-sqlite3 (#1013,
  #1024).
- **Live video with a read-only go2rtc.yaml**: stream changes go2rtc applied but could not save are
  no longer reported as failures (#1057).
- **Slide inspector labels** no longer run under their slider (#1073).
- **A failed Socket.IO script load no longer breaks the dashboard's navigation** (#1019).
- **`upgrade.sh` warns** when an older player package in DATA_DIR would be offered instead of the
  release's (#929).
- **About 930 dashboard strings** that were hard-coded in English are now translatable (#1075).
- **Web players: a video could be skipped, leaving the previous widget on screen for up to 5
  minutes**, when the playlist changed while a widget was still loading (#1087). A freeze hold had
  the same gap. Found on the LG webOS emulators during release testing; 3.2.6 has the same bug.
- **A TV remote can end the kiosk attract loop** (#1088). Before, only a touch or a pointer click
  woke it; a remote key (Down, Enter, OK) now does too on the web players, the LG webOS app, Android
  and the native player, and that key never reaches the kiosk page. Escape (Back on Android) still
  opens the settings PIN, and volume keys still change the volume.
- **Slide clocks and dates show the screen's time zone** (#1089) when the element names no zone
  of its own, instead of the panel's operating-system clock zone (often UTC on signage). A screen
  left on the default UTC that never reported its own zone keeps the panel's clock. Screens showing
  such a slide reload it once after the upgrade.
- **Samsung Tizen: a one-item playlist that gained items stayed on its first item** until a refresh
  (#1090), when the new playlist still contained the item on screen. It now rotates on: a looping
  clip finishes its pass, anything else gets its normal duration. Found on the Tizen 7.0 emulator;
  3.2.6 has the same bug.
- **LG webOS: Back opens the app's setup screen even when the player has keyboard focus** (#1091).
  Before, Back did nothing while focus sat inside the player.
- **Samsung: our docs said URL Launcher could open `/player`. It cannot** (#1086). URL Launcher
  (Custom App on newer firmware) installs a signed app from `<your server>/tizen` and needs a
  Samsung partner-signed `.wgt`; pointed at `/player` an SBB box shows "unable to load the player".
  For signage panels and SBB boxes without a signed build, open `/player` in the display's **Web
  Browser** (under Home, Features or Source) and set its Refresh Interval to Off. The README, the
  Samsung guide, the MagicINFO pages, the migration wizard and the `/tizen` page are corrected.

### Configuration (new environment variables)

All optional. Defaults keep 3.2.6 behaviour.

| Variable | Meaning | Default |
|---|---|---|
| `AI_TIMEOUT_SCALE` | Multiplies AI timeouts for workspaces that have not picked an AI model speed. Clamped 0.5 to 6. | `1` |
| `AI_NODE_ID` | This server's id for background AI jobs. Only needed when several processes share one DATA_DIR. | generated once into `AI_JOBS_DIR/node-id` |
| `AI_JOBS_DIR` | Folder for background AI job pictures. Use a dedicated folder. | `DATA_DIR/ai-jobs` |
| `ST_HIDE_MIXER`, `ST_HIDE_WALLS`, `ST_HIDE_QUEUE`, `ST_HIDE_CURBSIDE`, `ST_HIDE_KIOSK`, `ST_HIDE_QR_CODES` | Hide that dashboard page (`true`, `1` or `yes`). In scale-out, set them on every node. | off |
| `RSS_MAX_BYTES` | Largest RSS/Atom feed a data source reads (bytes or `8MB`). Clamped to 32 MB. | `2MB` |
| `PLUGIN_DATA_DIR` | Where plugins keep their own files (family apps data). | `DATA_DIR/plugin-data` |
| `GO2RTC_API_USERNAME`, `GO2RTC_API_PASSWORD` | HTTP basic auth for go2rtc's API; must match `api.username` / `api.password` in go2rtc.yaml. | unset |
| `LAN_FENCE`, `LAN_FENCE_SCOPES` | Server-wide trusted networks for login-free writes (self-hosted only), and which families they cover. | off; `screens,automation,staff` |
| `OIDC_<SLUG>_DOMAIN_JOIN` | Let a generic OIDC instance provider join people to the organization that verified their domain. | `false` |
| `SERVER_FOLDER_ROOTS`, `SERVER_FOLDER_REQUIRE_MOUNT`, `SERVER_FOLDER_SETTLE_SEC` | Folders on the server's disk that workspaces may sync; whether each must be a mount point; how long a file must be unchanged before it syncs. | unset; `true`; `60` |
| `RATE_LIMIT_CONTENT` | Content operations per minute (`0` turns the limiter off, for example on a LAN). | `30` |
| `RATE_LIMIT_UPLOAD_CHUNKS` | Upload chunk requests per minute for an open upload (`0` off). | `1200` |

`VIEW_TRUSTED_PROXIES` also accepts `cloudflare` (Cloudflare's published ranges). Directories,
calendars, Home Assistant or Immich on your LAN must be allowed with `OUTBOUND_ALLOW_HOSTS` (for
example `OUTBOUND_ALLOW_HOSTS=dc1.acme.local,dc2.acme.local` for LDAP), see
docs/outbound-requests.md.

### Database

Migrations run on first start. New tables: `ai_jobs`, `ai_job_parts`, `ai_job_assets`,
`cloud_folder_playlists`, `content_image_as_video_variants`, `data_source_images`,
`data_source_image_fields`, `org_removed_members`, `org_removed_emails`. New columns on
`ai_settings`, `cloud_folders`, `cloud_folder_items`, `content` (`taken_at`), `data_sources`,
`organizations`, `org_sso_providers` (LDAP), `users` (pending email change) and `workspaces`
(`lan_fence`). The library folder tables are rebuilt once to allow slide deck folders. One-time
start-up jobs: released playlists copy their mute setting, invalid time zones are reset, removal
records are backfilled, and existing photos' capture dates are read in the background.

### Dependencies

- New: **ldapts 9.3.1** (MIT) for directory sign-in.
- **jimp 2.2.1** (#1058), **engine.io 6.6.13** (#974), **ws 8.23.1** and **minimatch 11.0.9**
  (#984), **fast-xml-parser 5.12.1** (#1015), patched **go2rtc 1.10.0** image (#1056), and routine
  server updates (AWS SDK, MSAL, express-rate-limit, node-ical, nodemailer, Stripe, puppeteer-core,
  sharp) (#936, #1049). Roku dev tooling: cross-spawn 7.1.2 and zod 4 (#982, #1025).

### Upgrade notes

- **If you applied a fix between releases** (docs/operations.md), put those files back
  (`git checkout -- <files>`) and remove any file you added before upgrading: 3.3.0 contains those
  fixes, and the upgrade needs a clean tree.
- **git + systemd installs:** run `npm ci --omit=dev` in `server/` (the updater does) to pick up ldapts and
  jimp 2. The Docker image already has them.
- **Live video:** if go2rtc.yaml has `api: token:`, replace it with `api: username:`, `password:` and
  `local_auth: true`, set `GO2RTC_API_USERNAME` / `GO2RTC_API_PASSWORD` to match, and remove any
  `streams: {}` line. See docs/live-video.md.
- **AI:** workspaces whose image endpoint is on a different host from the text endpoint and had no
  image key need one (Settings > AI). Open Settings > AI once after upgrading to check the warnings.
- **Scale-out:** set any `ST_HIDE_*` switches on every node. For the trusted-networks fence, list the
  replicas in the primary's `VIEW_TRUSTED_PROXIES`.
- **Behind Cloudflare with the trusted-networks fence on:** set `VIEW_TRUSTED_PROXIES=cloudflare`
  (plus anything that connects locally, such as `127.0.0.1` for cloudflared), or fenced requests are
  refused.
- **Approval workspaces:** reviews of "On this day" playlists that are waiting at upgrade must be
  submitted again.
- **Every slide with media and every widget page reloads once** on screens after the upgrade.
- **Plugins:** back up `PLUGIN_DATA_DIR` along with the database if you enable family apps.

## 3.2.6

Thanks to **@Omniflux** for asking for Google Drive folder sync (#914) and for pointing out that
self-hosted servers were showing screentinker.com's terms (#923), **@KiwasoVR** for reporting and
testing the Raspberry Pi 3 white screen (#833, #907), **@lvh-oloRotonde** for the Xibo import reports
(#900, #902, #920), and **@olchinga-de** for asking for free text in the news ticker (#912).

### ⚠️ Security

Low severity, found in internal reviews.

- **Public pages counted limits per exact IPv6 address** (#918). The curbside check-in, "Now serving"
  queue and content request pages keyed their rate limits, caps and wrong-link lockouts on the full
  address, so one IPv6 host could rotate through its /64 for a fresh budget each time. They now count
  the /64, as pairing already did. Logs keep the full address.
- **A new trigger's token was written to the server log**, and network trigger tokens were compared
  with a plain string compare. Neither happens any more (#896).

### ⚠️ Behaviour changes

- **Self-hosted servers no longer show screentinker.com's terms and privacy policy** (#923). With
  `SELF_HOSTED=true`, `/legal/terms` and `/legal/privacy` show a short page saying the server is run
  by its operator, or redirect to your own pages if you set `TERMS_URL` / `PRIVACY_URL`. The hosted
  service is unchanged.
- **Search engines (#913):** a published page on `www.` redirects to the `APP_URL` host (screens, the
  API and downloads are never redirected); `/downloads`, `/guides.html` and `/admin.html` redirect to
  the real pages; an `.html` address that does not exist is now a 404 instead of the dashboard; the
  Markdown renditions, installers and dashboard shell are marked `noindex`.
- **The dashboard now tells you when a screen refuses a command** (a toast), and the server logs
  every refusal (#910).
- **"Clear update cache" is only offered for Android and the native players**, the ones that
  implement it. On BrightSign and SCAP webOS it reported success but did nothing (#919).
- **The news ticker starts with its text already on screen** and loops with no gap (#921).

### Added

- **Curbside pickup** (#898). Each parking spot gets a QR code; customers check in with their order
  number, staff see who is waiting on a private link and tap "We got you", and a screen widget shows
  order numbers only. At most 2 open check-ins per network, texts are editable, and it works on old
  TV engines. See docs/curbside-pickup.md.
- **Google Drive folder sync** (#914, requested by @Omniflux). An organization admin adds its own
  Google Cloud service account key (stored encrypted, never shown again), shares a Drive folder with
  that account, and the folder syncs into the library like a SharePoint/OneDrive folder, optionally
  as its own playlist. A folder that is unshared, trashed or out of reach stops the sync with an
  error and removes nothing (#917). See docs/cloud-documents.md.
- **Cloud folders sync their subfolders** (Google Drive and SharePoint/OneDrive, #925). A new folder
  includes its subfolders (up to 5 levels, 200 subfolders), and the playlist plays in path order
  (`2026-08-28/…` before `2026-08-29/…`). Folders added before 3.2.6 keep syncing only their own
  files until you press **Include subfolders** on them; their summary now says how many subfolders
  they skip. If any subfolder cannot be listed, the rest still syncs and nothing is removed.
- **Your own messages in the news widget** (#912, requested by @olchinga-de). Up to 20 lines of free
  text (for example "Elevator out of service"), each with an optional time to stop showing it, in the
  ticker, the headlines look, or on their own without a feed.
- **Samsung MagicINFO in the import wizard** (#903): a step-by-step guide for moving off MagicINFO
  before its end of support, and a "moving off MagicINFO" page on the site.
- **Samsung Tizen: the live debug log works** (#911). Turn it on from the screen's page to stream
  the player's log, starting with the lines from before you turned it on; it stops on its own after
  30 minutes.
- **A social preview card** for shared screentinker.com links (#905, #906).
- **Copyright and DMCA notices in the terms** of the hosted service, with its designated agent
  (#922).
- **For contributors:** an OWASP Top 10 static security scan and an `npm audit` gate run in CI. The
  scan's baseline may only shrink; mark a reviewed line with `// security-ok(rule): reason`. See
  CONTRIBUTING (#894). Operators: how to apply a fix between releases, docs/operations (#909).

### Fixed (players)

- **Raspberry Pi 3: videos showed a white screen** (#833, reported by @KiwasoVR; #907). Debian's
  Qt 6.8 leaves out the video shaders OpenGL ES 2 GPUs need, so the player now ships its own copy,
  only on Qt 6.8.1/6.8.2 where they are missing. Not yet confirmed on Pi 3 hardware; please report how it
  goes. 1080p may still be too much for a Pi 3's memory.
- **LG webOS shell without SCAP no longer claims it can update itself**; `/webos/version.json` is
  readable from the packaged app, and the shell reads its config on webOS versions where `fetch`
  fails on `file://` (#897).
- **News ticker: a short message left the screen black between loops** (#921). Widget pages are
  rendered as version 4, so screens that already show a ticker fetch the fixed page (#924).
- **Samsung Tizen: a widget edited while on screen kept its old page** until the playlist was
  reassigned. It now re-renders, as the web player does (#924).
- **Curbside widget: long order numbers were cut off** ("Order ORD-20…" on a 1080p screen); the
  order column takes the free space and the text shrinks to fit (#924).

### Fixed (dashboard)

- **The live debug log, system capture, player settings and Clear update cache were refused with
  "invalid command type"** since 2.1.5, so the debug log panel opened and stayed empty (#908).
- **Widgets: Save sometimes created a widget with no type and every save failed** until you left the
  page, when the page rendered twice in a row (#916, plugin cards #919).
- **Billing: someone on a trial could not buy the plan they were trialing** (the "Current" card had
  no buttons), and sale prices showed one cent digit ($9.9) (#899).

### Fixed (server)

- **Xibo import downloaded no media on Xibo 3 and 4** (#920, reported by @lvh-oloRotonde). It used
  `/library/download/{id}/{type}` as Xibo's API description says, but the CMS only routes
  `/library/download/{id}`. An empty download (Xibo's sendfile mode set up wrong) is now named as
  that, not "not an image, video or audio file".
- **The import wizard's connection errors name the host and the real cause**: a name that does not
  resolve, a private address with the `OUTBOUND_ALLOW_PRIVATE` hint on self-hosted, a reset
  connection (#902, reported by @lvh-oloRotonde in #900).
- **Images under `/assets/` can be shown by other sites** (Cross-Origin-Resource-Policy), so link
  previews show their picture (#901).

### Dependencies

- **jimp 1.7.0** (zod 4): clears the 29 high `npm audit` findings that all came from zod 3 (#893).

## 3.2.5

Thanks to **@Omniflux** for the content inspector details (#884), **@Kirial** for the Grafana kiosk
fix (#869), **@lpfxh** for reporting the incomplete Simplified Chinese (#882) and **@MashaWaleed**
for the Android HTML widget crash report (#883). @Omniflux and @Kirial each authored 1 of the
commits in this release.

### ⚠️ Security

Upgrade, especially on hosted or multi-tenant installs. All found in an internal review
(GHSA-885f-qv76-v54j).

- **Stored XSS in the playlist preview banner.** Layout, zone and item names were written into the
  player's preview banner as HTML, on the dashboard's origin, so an editor could run script as an
  admin who opened Playlist Preview. The banner is now plain text.
- **Deleting another tenant's media through `subtitle_url`.** `PUT /api/content/:id` stored any
  `subtitle_url`, and file clean-up only counted that one column, so deleting your own item could
  delete another tenant's file. The route now only clears it, clean-up counts every file column,
  and imports drop it.
- **The template sandbox was skipped on the SSSP3 linked-widget path** (`?compat=sssp1228`), so a
  template's script ran on the dashboard origin from a public URL. The template's sandbox CSP is
  now applied there too.
- **Pairing-code guesses were limited per exact IP.** With a dashboard session an attacker could
  rotate addresses (an IPv6 /64) and keep guessing. Failures now count against the account and the
  client network.
- **A crafted HTML bundle could stall the server** (quadratic inlining on the main thread, uncapped
  caches). The inliner is linear, the entry page is capped at 2 MB, and results are cached.
- **Hosted: any organization owner could pre-register a verified account for any email** through
  Add User. On hosted, accounts added by anyone but a platform admin now have no password and an
  unverified address until the person sets a password from a link mailed only to them.

### ⚠️ Behaviour changes

- **Hosted Add User:** org owners and admins no longer set the new person's password. The person gets
  an email to set it (valid 7 days, single use); without mail configured they use **Forgot
  password**. Platform admins and self-hosted installs are unchanged.
- **Using a password-reset link now also verifies the email address**, since it proves the inbox.
- **HTML bundles whose entry page is over 2 MB** (or entry plus inlined assets over 8 MB) are now
  refused with 413 instead of rendered.
- **`PUT /api/content/:id` rejects a `subtitle_url`** other than `null`/`''` (clear) or its current
  value: upload subtitles with `POST /api/content/:id/subtitle`.
- **Old browsers opening `/player` go to `/player/legacy`** automatically (LG webOS 4 to 6,
  Tizen-era Chromium), so "Play via URL" on those panels no longer shows a black screen.

### Fixed (players)

- **Android: a WebView renderer crash took the whole player down, or left zones black** (#883,
  reported by @MashaWaleed; #888). Every WebView now handles a renderer crash, including the
  full-screen view on a screen that starts straight into a zone layout and the replacement view after
  a second crash. Zones, picture-in-picture and video-wall zones mount their content again in a fresh
  WebView, at most 3 times a minute per area. On very old WebViews that run the renderer inside the
  app, updating Android System WebView is still needed.
- **Android: screenshots no longer show a stale frame of a stopped video**, and the player logs why
  it declined to show standby content (#872).
- **LG webOS / old Chromium: `/player` sends engines without modern syntax to `/player/legacy`.**

### Fixed (dashboard)

- **The weather widget's language list never loaded** (it always fell back to the dashboard's own
  languages) (#889).
- **Pages no longer throw errors when you leave them mid-load** (playlists, schedule, reviews,
  triggers, workspace members, platform status debug) (#889).
- **Platform → Users can assign hidden plans**, such as a customer's own plan (#885).

### Added

- **The content inspector shows more of an item's details**: MIME type, custom metadata, YouTube,
  subtitle, audio guide and pre-rotation settings, RTSP TLS validation, and audio guide tracks
  (#884, by @Omniflux).
- **Simplified Chinese is complete** (#886, reported by @lpfxh): every dashboard string, and the
  Traffic page no longer falls back to English. Machine-translated; corrections are welcome.

### Fixed (server)

- **Grafana dashboards on screens showed Grafana's sidebar, top bar and toolbar again on Grafana
  13.3** (#869, by @Kirial). From 13.3, Grafana no longer treats the bare `kiosk` that ScreenTinker
  sent as kiosk mode. ScreenTinker now sends `kiosk=1`, which is kiosk mode on Grafana 13.0 and 13.3
  alike. Single-panel widgets were not affected.
- **Email verification failed for people whose company scans links in email** (#876). Microsoft
  Defender Safe Links, Mimecast, Proofpoint and similar open every link in a message before the
  person does. The verification link verified on that first open, so the scanner used it up and the
  person's own click showed "verification failed". The link now opens a **Confirm my email** page,
  and only its button verifies. Opening an already-used link goes straight to sign-in as verified
  instead of showing an error.
- **A link scanner could publish a community hardware report without review** (#876). The review
  email's **Approve and publish** and **Reject** links acted on the first open, so a scanner
  following them decided the report. Each link now opens a page showing the report and a button,
  and nothing changes until the button is pressed.

### Dependencies

- Server minor and patch updates (#881). better-sqlite3 stays on 13.0.x: 13.1 and 13.2 make a
  corporate playlist lookup about 40x slower (#878). Refreshed Node, Go and Docker base images
  (#873, #879, #880) and actions/setup-java (#874).

## 3.2.4

### ⚠️ Security

Upgrade if people outside your own team can edit kiosks, widgets or schedules, and on any hosted or
multi-tenant install.

- **Kiosk "page" buttons could run `javascript:` on the dashboard's origin** (GHSA-g46x-g9mc-g2hp,
  reported by bigcrushes; GHSA-c3qc-939f-j4f4, reported by orshih6). Any kiosk editor could store a
  button that ran with a visitor's dashboard session when tapped. The render only follows http(s)
  or same-server paths (including pages saved before the fix), the API refuses other schemes
  (`KIOSK_BAD_ADDRESS`), and the render is a sandboxed null origin.
- **The widget sandbox opt-out could expose other tenants' sessions on a shared server**
  (GHSA-2cc7-p32g-q7f4, found in an internal review). It is now self-hosted only: hosted orgs that
  had turned isolation off are isolated again, and a text widget never renders same-origin,
  whatever the setting.
- **Fingerprint reclaim could take over another tenant's offline screen** with a shared per-model
  fingerprint. Only per-install (salted) fingerprints reclaim a claimed screen, and the removed-screens
  list no longer returns raw fingerprints (re-adopt uses an opaque reference).
- **A valid decoy code reset the pairing-code lockout.** A successful pair now forgives one failed
  guess, and failures expire after the lockout window.
- **Editors could publish without review:** changing a schedule's content and editing a live kiosk
  page now go through approval like creating them, and kiosk edits honour the head-office lock.
- **The admin-only playlist lock (#714)** is enforced on the assignment, reorder, copy-to and
  revision-restore paths, not only in the playlist editor.
- **`http_request`, `kiosk_unlock`, `unblock_uninstall`, `status_bar`, `set_time`, `update` and Wi-Fi
  changes are admin-only**, like `shell` in 3.2.3, and `http_request` results go only to people who
  may run commands (viewers received them).
- **A local `docker build` copied live databases, backups and secrets into the image:** `.dockerignore`
  now matches them anywhere in the tree. Release images were not affected.

### ⚠️ Behaviour changes

- Editors no longer get Kiosk off, Force update / Update firmware or Wi-Fi edits; workspace admins do.
- On hosted, the widget isolation switch is gone; an org that had it off is isolated again.
- A web player with no storage (private mode, kiosk browsers that wipe storage) re-pairs after a
  reload instead of reclaiming its old screen.
- With approval required, changing a scheduled playlist's content or a live kiosk page waits for a
  reviewer (`approval_pending: true` / `review_required`).
- Android: turning off a wall mute restores the item's sound straight away.

### Fixed

- **Stability:** an error in the heartbeat tick (a busy SQLite, one bad device row) no longer exits the
  server; one connection entry per socket, and stale entries are reaped, so a flood of unpaired
  connections can't grow memory and usage rows forever.
- **Roku and Tizen unpaired after an outage:** heartbeats queued while the server was down reached
  it before register, and the "register first" reply wiped the pairing. The server marks that reply
  retryable, both players keep their identity, and Roku drops stale heartbeats.
- **Android:**
  - reconnects wait out a server throttle instead of retrying in 3 s (#314);
  - a WebView renderer crash no longer kills the app;
  - muted content stays muted across triggers, talk sessions and wall mutes;
  - zone WebViews are destroyed when replaced;
  - a failed silent update install falls back to the install prompt;
  - the offline plan is parsed and saved off the main thread, and only when it changes.
- **Web player:**
  - a YouTube item no longer stalls the playlist when the YouTube API or embed can't load;
  - a slow image can no longer replace newer content such as an emergency alert;
  - a play that started offline and ended online no longer produces a fake proof-of-play record with
    the wrong content and hours of duration.
- **webOS:** a failed or interrupted self-update is retried (5 h back-off, 4 attempts per version)
  instead of being skipped for good.
- **Schedules:** a recurring 24-hour window (00:00 to 00:00, or 09:00 to 09:00) now plays all day, as
  the calendar shows it.
- **Guides:** the tutorial videos for slides, QR codes, social feeds, widgets, kiosk, data sources,
  triggers, emergency alerts, alerts, automation, head office, content requests and reports are
  embedded in their guide pages.

## 3.2.3

### ⚠️ Security (GHSA-rvxj-33gm-crwp, reported by bold-media-group)

Upgrade if people other than you have **editor** or **viewer** logins in your workspaces (#866).

- **Editors could run shell commands, install APKs, change the server URL and open the Terminal on
  screens.** The server checked only write access. `shell`, `install_apk`, `set_server_url` and the
  PTY are now limited to workspace admins, org owners and admins, and platform admins (API tokens:
  their owner's role), at the one delivery point every path uses.
- **Every workspace member, viewers included, received other users' shell output and debug logs.**
  They now go only to people who may run a shell.
- **The full session token was put in screenshot URLs** (and the database backup and account export
  links), so it reached proxy logs and browser history. Screenshots load with the Authorization
  header; the export uses a single-use 60-second ticket; `?token=` no longer works on these routes.
- `trigger_clear_all_token` is no longer sent to viewers, API tokens or device lists; brand names
  are plain text.
- Lower-severity hardening from the same report:
  - "New URL" / "Clear" on a web-player link now also replaces the device token of anything that
    redeemed the old link.
  - API tokens can't re-fetch an existing screen's enrol key.
  - Only the leader's wall sync is relayed.
  - Size caps on queued commands; remote key/touch rate limits.
  - Editors can't delete live content while approval is required.
  - Password lockout (and no partial writes) on account password change.
  - Device-owner QR uses the configured public address.
  - RSS feed URLs stay out of the public widget page.
- Android player: auto-confirms only its own update's install prompt, bounded remote image reads,
  trigger listener limits, play-once triggers end and honour `max_duration_sec`, URLs redacted
  from debug logs.
- BrightSign server mode: plain-HTTP payload URLs only to LAN hosts, no HTTPS→HTTP redirects, an
  installed server is never replaced without a checksum, and the payload defaults to the box's own
  server.

### ⚠️ Behaviour changes

- Editors no longer see Terminal, Install APK or Change server URL.
- On Android panels that are not device owner, a pushed APK install needs a tap on the panel.
- After "New URL" or "Clear", a screen that was enrolled through the old web-player link needs the
  new link (or a re-pair).
- BrightSign server mode: a public `http://` payload URL needs `allowInsecurePayloadUrl: true`; with
  no `payloadUrl` set, the box now updates from its own configured server.
- With approval required, editors can't delete content a published playlist plays.

### Fixed

- **Copy to another screen dropped dayparting, enabled/muted and other item settings**, and copied
  nothing from a screen that inherits its playlist (#866).
- **Weekly and monthly schedules with an interval** ("every 2 weeks") showed on every week in the
  calendar; wall and group schedules ignored a screen's reported timezone (#866).
- **Android offline schedule plan** replaced the whole payload at each boundary (layout, wall tiling
  and sync were lost) and was cached as if it came from the server (#866).
- Web player: a live data-field update could re-render the wrong item; a failed video kept its
  memory; the shell is served from cache when the server returns a 5xx (#866).
- webOS compared version numbers as text (#866).
- A screen moved into another workspace could skip the one-trial-per-screen check, and a single old
  payment counted as a paid team (#866).
- Device secrets were left in some device-added broadcasts; one unpaired client could trip the
  reconnect limiter for a paired screen (#866).
- Turning widget sandbox isolation off never reached screens already showing widgets (#864, reported by Bette on Discord).
- Dashboard language and theme now follow the account, not just the browser (#865).
- Pricing cards showed a per-screen price that contradicted the sale price (#863); trial-to-paid
  funnel bars rendered empty since the 3.2 themes (#862).

## 3.2.2

### ⚠️ Upgrade note: git + systemd installs using Update now

On 3.2.1 and earlier, the instance updater ran `npm ci` as the service user with the home directory
from `passwd`. The README created that user with `useradd -r`, which records `/home/screentinker`
but never creates it, so `npm ci` failed part-way through (`TAR_ENTRY_ERROR ENOENT`) and the
automatic rollback, which runs the same step, failed too, leaving the server unable to start. The
database was never touched. Docker installs are not affected.

**The updater runs an installed copy**, so pressing Update now to get 3.2.2 still runs the old,
broken one. On a git + systemd install with the updater, first give the service user a home (once,
as root), then upgrade, then refresh the installed updater:

```bash
mkdir -p /home/screentinker && chown screentinker:screentinker /home/screentinker
# Update now (or scripts/upgrade.sh v3.2.2), then:
sudo scripts/updater/install-systemd.sh
```

### Fixed

- **Muted items could play with sound on the web player** (#861). Unlocking audio (the
  `?autoplay_audio=1` start-up, or the first touch on a touchscreen) set `muted = false` on every
  video on the page, so an item the operator had muted (a layout zone item, or a full-screen clip)
  played out loud until something re-applied mute. After a reload on an `autoplay_audio=1` screen
  this happened every time. Unlocking now re-applies each item's own mute; an alarm overlay is still
  un-muted. Found by a CI test that had looked flaky; the test now fails on any audible moment.
- **Update now could not install on a git + systemd server, and its rollback failed the same way**
  (#860). The updater now gives `npm ci` a home the service user can write: its own if writable,
  otherwise a private one under `/var/cache/screentinker-updater`. The README creates the user with
  `useradd -r -m`, so new installs get a home from the start.
- **`scripts/updater/install-systemd.sh` called a valid checkout "not inside a ScreenTinker git
  checkout"** (#857). It ran `git rev-parse` as root in a checkout owned by the service user, which
  git 2.35.2+ refuses ("dubious ownership"); it now asks git as the checkout's owner.
- **One systemd service name** (#857). `scripts/install-service.sh` created `remotedisplay.service`
  while the README, `upgrade.sh` and the updater expect `screentinker.service`. New installs get
  `screentinker.service`; a machine that already has `remotedisplay.service` keeps it, and
  `install-systemd.sh` and `upgrade.sh` find either.

### Tests

- **No more cross-suite port collisions** (#861). The test port helper handed out ports from the
  kernel's ephemeral range, which a parallel suite's server could then take for its own internal
  listener, so one suite's requests reached another suite's server (three CI "flakes" in one day).
  Ports now come from below that range and are checked bindable.

### Docs

- **Running ScreenTinker with Docker** (`docs/docker.md`, #859), and the admin-reset command in
  `docker-compose.example.yml` corrected to `node ../scripts/reset-admin.js`.
- **Broadcast streaming in Docker** (`docs/broadcast-docker.md`, #858): the "-av" image that adds
  Chromium, Xvfb and PulseAudio for stream out and recording.

### Credits

- Omniflux (on Discord) reported the updater, installer and service-name problems and tested the
  installer fix on their own server.

## 3.2.1

### Added

- **Native 4K video on Android, opt-in per display** (#855). Most Android TV boxes draw their UI at
  1080p while the HDMI output is 4K (a Chromecast with Google TV shows `3840x2160 (UI 1920x1080)`),
  and the player's TextureView is drawn into that UI layer, so a 4K clip was scaled to 1080p and back
  up. The new **Native 4K video (hardware video plane)** setting plays full-screen video on a
  SurfaceView, composed by the display hardware at the output resolution. It applies only when no
  view transform is in play: rotated screens, video walls, pre-rotated clips, fisheye and audio
  items keep the TextureView, as do layout zones. On the plane a clip hard-cuts in and out and shows
  black in screenshots and remote view. `devices.native_video` (default 0); the payload carries
  `native_video: true` only when it is on, so other screens get the same payload as 3.2.0. Not yet
  verified on hardware at the time of release.

- **Show on a screen, from the queue card** (#849). One button finds the queue's Now serving widget
  (or creates it) and adds it to a playlist you pick, as a draft, with links to the playlist and to
  edit the widget.

### Fixed

- **Transitions inside layout zones on the web player** (#853, issue #851). A Transition widget in a
  zone was resolved by the server but ignored by the player, so adding a small clock zone turned the
  content zone's crossfade into a hard cut, with a blank frame while slow content loaded. The next
  item is now built in a layer over the outgoing one, revealed once loaded (2.5 s cap), faded in over
  the transition's duration, and the old content removed after. Every effect plays as a plain
  crossfade in a zone. No transition, YouTube, HLS, HOLD and the trigger overlay keep the hard cut.
  The Android, Tizen and native players still hard-cut in zones.

- **An Android panel rebooted inside a scheduled-off window stayed offline until morning** (#850).
  The schedule blanked the screen seconds after boot, before Wi-Fi had associated, and with the
  screen off Android barely scans; field panels sat offline for hours every night. A scheduled off
  now waits for the server connection (at most 3 min) and for the boot to settle (2 min of uptime),
  and a network drop in the first 10 min relights the panel until it reconnects.

- **The power schedule told a current Android player to update** (#856). A 3.2.0 player showed
  "cannot blank its display on a schedule yet ... updates its player (2.1.6 or later)". The Android
  player declares power schedules only as device owner, device admin or with its accessibility
  service on, so an Android player at 2.1.6 or later now gets a note naming the missing permission
  and where to grant it (Settings, Accessibility, RemoteDisplay).

- **The getting-started guide could run past its last step** (#854). Overlapping async steps (for
  example Use sample still uploading while Show the same as was pressed) advanced it twice, after
  which Go to Dashboard did nothing. Async work now advances only from the step it started on, the
  step index is clamped, and one way of filling the screen runs at a time.

- **README: the Production Deployment steps work on a clean server** (#852): Node 22 from
  NodeSource, `npm ci --omit=dev` before the `chown`, `sudo tee` for the unit file, and
  `daemon-reload`.

### Credits

- @visimpres-glitch authored 1 of the 7 commits in this release: the Android scheduled-off reboot
  fix (#850), measured on their customers' panels.
- @arminfauland reported #851 with the root cause and the design #853 follows.

## 3.2.0

### Added

- **"Now serving" queues** (#843). Customers take a number from a QR code (`/queue/<token>`), staff
  call numbers from a phone or tablet with no account (`/queue-staff#<key>`, the key never in a URL
  path or log), and a **Now serving** widget shows the current number in any layout zone while the
  rest of the layout keeps playing. The customer page shows the number being served and how many
  are ahead. Next, Call number and Start of day run in transactions; tickets are idempotent per
  browser; the queue restarts at midnight in its own timezone. An optional two-tone chime plays
  once per called number when both the widget's chime (off by default) and the staff switch are on.
  Setup in `docs/now-serving-queue.md`.

- **The "Now serving" chime on every player that can play it** (#844): Android (incl. walls),
  Samsung Tizen, the native Pi / Windows player, Roku (polls the queue and plays a bundled WAV),
  webOS and BrightSign. Never on load or a new day, at most one per 3 s, silent when the item is
  muted and on a wall follower. Not on SSSP3, which does not render the queue widget yet.

- **Uploaded audio files play** (#846). MP3, M4A, Ogg, WAV and FLAC uploads were accepted but every
  player skipped them ("skipping item with unrecognised type: audio/mpeg"). Every player now plays
  an audio item through its video path (mute, live mute, skip on error, advance on end, loop). Full
  screen shows a dark "now playing" card with the file name; in a zone it plays with no picture,
  heard in the first zone on the web player and Tizen. Roku skips Ogg. SSSP3 is unchanged.

- **Broadcast view and the vision mixer, self-hosted only** (#839). A Preview / Program mixer desk
  with transitions, keyed graphics, scenes and camera control; stream out to YouTube, Facebook,
  Twitch, any RTMP or SRT, or record to a file (a server-side Chromium renderer, encoded by ffmpeg);
  a sound console with full channel strips, a master limiter and sound pads; browser guests with a
  green room, background cut-out and mix-minus; and a running stream shown on signage screens in lip
  sync. The renderer runs as an unprivileged `st-render` user when the server runs as root. No GPL
  code is bundled: ffmpeg, Chromium and PulseAudio are operator-installed system packages, and the
  dashboard shows the ffmpeg licence notice. On the hosted service none of it exists (`/api/mixer`
  answers 404 `on_prem_only`). `docker-compose.example.yml` gains `init: true`.

- **Dashboard themes** (#839): Graphite (the new default), Control room, Light, and Classic (the
  3.x look). The Barlow typeface is bundled with its OFL licence.

- **Organization hand-over and leave** (#839). An owner can give an organization to someone in it,
  and a member can leave (the owner only by naming a successor); screens and files a leaver added
  move to the owner's plan. A platform admin deleting an organization is first shown any Stripe
  subscriptions still charging for it.

- **Per-organization billing, off by default** (#839). With it off, limits and Stripe stay per
  person exactly as before. `scripts/org-billing-switch.js` (`status`, `to-organizations`,
  `to-people`) switches it and refuses while organizations and owners disagree.

- **Duplicate a whole slide** (#832, #841): right-click a slide in the filmstrip, or **Duplicate
  slide** on the Slide tab. The copy is a new, unpublished slide placed after the original. The
  server now also treats a second slide claiming the same `widget_id` as unpublished, so a copy can
  never replace its original on screen. Requested by @WirAGDD.

- **API tokens can pair a screen and create a web player** (#827, #831). `POST /api/provision/pair`
  and `POST /api/devices/web-player` accept a `full`-scope workspace token, bound to the token's
  workspace and audited. Rate limited per token, with the failed-code lockout per token owner.
  Requested by @freefos.

- **Tizen follows the offline schedule plan while disconnected** (#825, #842), as Android does
  since 3.1.4: playlist A, a gap, playlist B, from cached media only, committed only once every file
  it needs is cached. Every Tizen 5.0+ panel on the new WGT opts in, so the server attaches the plan
  (usually a few KB, at most 2 MB) to its payloads. Requested by @MashaWaleed.

### Changed

- ⚠️ **webOS and BrightSign videos now play their sound** (#844). Their shells pass
  `autoplay_audio=1` so the queue chime can play; operator mutes, wall followers and the remote
  mute still apply. Mute an item if it should stay silent on these players.

- ⚠️ **YouTube items without "Play to end" stop at their duration on full-screen web players**
  (#828, #830), as they already did in zones and on Android. Mostly items made before "Play to end"
  existed; new YouTube items default to it and are unaffected.

- **Screen share says why there is no sound** (#838), from what was picked: a window (cannot carry
  sound), a tab with tab audio switched off, the entire screen without system audio, or Firefox /
  Safari (cannot share screen sound).

### Fixed

- **An emergency alert outranks a screen share** (#845, #847). A share running when a head office
  alert or a CAP feed alert is raised is ended (the presenter is told why), new shares are refused
  while it is live, and the meeting-room code / QR is hidden; both come back when the alert ends.
  A trigger fired at a screen directly hides the share and QR on the web, Android and native
  players until it clears. Reported by @ChrisChrome.

- **A YouTube live stream moves on at its item duration** (#828, #830). A live stream never ends,
  and its reported length is the time since the broadcast started. Reported by @MarcinWad.

- **Android: a screen share's sound plays as media, not as a voice call** (#840), the likely cause
  of silent shares on Android TV sticks (not confirmed on the reporting stick).

- **Web player: mute in a layout** works per item. An item muted in a layout zone kept its sound
  (live and after a reload), and muting the first playlist item silenced every zone, because the
  live toggle set one page-wide override checked against the first item; in full screen that
  override also stuck to every later item until a reload. Each zone's media now resolves its mute
  from its own item.

- **Native player: a video kept playing past its end after a live mute toggle** (#844). Every later
  event from the re-rendered item, including "ended", was dropped as stale.

- **Android: the live mute toggle reaches a full-screen widget** (#844); it matched `content_id`
  only, which a widget item has none of.

- QA fixes from #839, one invariant and test each: device credentials only for roles that may
  control the screen; the scheduler tick survives one screen's bad data; route errors answer in
  JSON and malformed input is a 400; an API token reads its own workspace's files; a one-off
  schedule is stored as a window it can run in; a layout change applies at once; `/flash` loads
  with or without the slash; `/favicon.ico` is served; the OpenAPI document matches the responses;
  and smaller ones listed in the PR.

- Dashboard wording: the Now serving widget's chime note lists every player that chimes (it still
  said web only), the queue page's activity list puts a space between the time and the event, the
  Broadcast guest note describes each guest's own strip and "Hears show", and the Broadcast view
  toast no longer promises a menu that view hides.

### Website

- New solution page **Queue management displays** (`/solutions/queue-management-display.html`),
  linked from the home page and the solutions hub.
- New guides: **Now serving queue**, **Music and audio** and **Broadcast view** (self-hosted), with
  screenshots from a real server. The emergency alerts, triggers and slides guides and the emergency
  alert solution page cover an alert outranking a screen share and duplicating a slide.

### Dependencies

- `fast-xml-parser` 5.12.0 (CVE-2026-126066, low; via `@azure/storage-blob`) (#848), `htmlparser2`
  12.0.0 (#837), and routine server, Actions and Docker bumps (#834, #835, #836).

### Contributors

Thanks to @MashaWaleed, @freefos, @MarcinWad, @WirAGDD and @ChrisChrome for the issues behind this
release.

## 3.1.5

### Added

- **One free trial per screen** (#826). Hosted only. When an account on a running trial pairs a
  screen, the screen is recorded in `trial_screen_ledger` under a hashed per-unit key (for the web
  player, its install salt only, never the model-level hardware hash). A trial that pairs the third
  screen one earlier unpaid trial already used is refused with `TRIAL_SCREEN_USED`, which opens the
  upgrade prompt; the first two pass (on production, ordinary accounts re-used one screen at most).
  Counted per account and per workspace, so invitees cannot split the move. Never applies to an
  account that has paid (Stripe, comped or invoiced), a paying team, an entry older than a year, or
  a self-hosted server; a row that stops counting passes to the next trial that pairs the screen. A
  one-time backfill seeds the ledger from current trialing and lapsed-unpaid accounts. Account
  deletion anonymizes an unpaid trial's rows and deletes a paid account's.

- **Trial re-use review in the daily admin digest** (#826). A running trial with three or more
  screens that shares a sign-in network with a recently lapsed unpaid trial, or holds screens an
  earlier unpaid trial used, is listed under "Possible trial re-use". A signal for a person, never
  a block. Each account is reported once (`trial_reuse_flags`), and only after an email digest was
  delivered.

### Changed

- **Invited signups join the team instead of getting their own workspace** (#826). An account
  created while an invite to its address is pending no longer gets a personal organization; the
  invite is where it lands. The "No workspaces yet" screen now lists the person's pending invites
  (verified addresses only, `GET /api/auth/my-invites`) with Accept, and offers "Create my own
  workspace" (`POST /api/auth/own-workspace`) wherever signups get one, so an unwanted invite can
  never keep anyone out. Joining a first workspace no longer bounces back to the empty screen.

- Trial length lives in `server/lib/trial-days.js`; new indexes on `devices(user_id)` and
  `device_fingerprints(device_id)`.

## 3.1.4

### Added

- **Native Samsung SSSP3 / Orsay player** (#806, with #802, #803, #805). A native player for
  Samsung's older SSSP3 / Orsay smart-signage panels, with legacy-compatibility rendering kept
  isolated from the modern path (#805) and server-approved media renditions bounded so an old panel
  is never handed a stream it cannot decode (#803). Contributed by @MashaWaleed.

- **Offline schedule plan** (#804, #818). The server resolves a device's schedule into a bounded,
  already-UTC timeline and attaches it to the payload (`offline_plan`), and a player that declares
  the capability pre-caches every state's media and transitions between scheduled playlists and idle
  gaps while disconnected, instead of replaying its last non-empty playlist past the end of its
  schedule. The SSSP3 and Android players (#819) both honour it. Requested by @MashaWaleed.

- **Live in-place data-source field updates on slides** (#790, #817). When a bound scalar field
  changes, the player patches just that value in the live widget instead of reloading the whole
  slide, so an animation or video no longer restarts on a data refresh. Behind an org flag
  (`live_field_patch`, off by default), slides only; templates keep the safe reload path.
  Requested by @olchinga-de.

- **LED screens: animation and remote settings** (#812). Animated GIFs and slides render on LED
  matrix screens, with remote brightness and a power limiter. A new **Traffic** page shows bandwidth
  served by kind, workspace and screen beside the NIC totals (#813). Contributed by @renebohne.

- **Configurable PDF import resolution** (#816). The maximum edge a PDF page is rendered at is now an
  organisation setting (1920 / 2560 / 3840, default 1920) instead of a fixed constant, so a site that
  needs sharper pages no longer has to patch the build. Requested by @olchinga-de.

- **Flash an ESP32 controller from the dashboard** (#823). René's esp-web-tools web-serial installer,
  vendored in and served at `/flash` (linked from Add Display), so an operator can flash a
  Seeed/Elecrow controller (LED wall, reTerminal e-paper, CrowPanel) over USB and have it point back
  at this instance (the server URL is pre-filled). Chrome/Edge/Opera desktop only; complements the
  existing OTA update path for already-paired devices. Firmware by @renebohne.

### Fixed

- **A slide fed by a data source only reloads when a field it shows changes** (#790, #814). A REST
  source that stamps a fresh timestamp on every fetch no longer reloads every bound slide; the server
  reloads only slides whose `{{ds:slug.key}}` tags name a changed key. Reported by @olchinga-de.

- **Recurring schedule occurrence semantics are defined** (#802), so the live resolver, the preview
  simulator and the offline plan agree on when a recurring schedule is active. Contributed by
  @MashaWaleed.

- **Recurring database corruption after the nightly backup is fixed** (#815). The 03:00 backup's
  cross-process VACUUM reader raced the off-thread TRUNCATE checkpointer; the checkpointer now pauses
  for the backup window, so a busy database is no longer at risk of free-list corruption.

- **Legacy web panels play cached video offline** (#820). On webOS / Tizen-era Chromium (e.g. Chrome
  79) a `<video src=url>` request bypasses the service worker, so a cached clip failed offline; a
  local, cached, size-bounded clip is now played from a `blob:` URL built from the cached bytes.

- **SSO: the SAML Issuer check stays in `issuerMatches`**, not node-saml (#811).

### Dependencies

- Routine server, Docker and Gradle dependency bumps (#807, #808, #809, #810), and two build-only
  security bumps: `decode-uri-component` 0.5.1 (Roku build tooling) and `setuptools` 84.1.0 (macOS
  packaging CI) (#821).

## 3.1.3

### Added

- **Library folders, search and quick views for Widgets, Playlists and Schedules** (#796, #801).
  The Content Library's sidebar now organises the other three: folders and subfolders with counts,
  All / Recently added / Unused (widgets, playlists) and All / Recently added / Active now /
  Upcoming / Expired (schedules), search, filters and sorting. Schedules get a **List** view next to
  Day/Week/Month. Folders are organisation only: filing lives in two new tables
  (`library_folders`, `library_folder_items`), so moving an item never writes the widget, playlist,
  schedule or playlist item, and no screen reloads. Existing items start in All. Deleting a folder
  moves what is inside up a level. Requested by @MashaWaleed.

- **Content requests can carry a website link** (#792, #800). A request form can take a web
  address as well as (or instead of) an image or video. Off on every form until an admin ticks
  **Website links**, optionally limited to listed domains. The address is checked like a file
  (http(s) only, no credentials, the remote-URL SSRF gate, quotas), becomes a webpage widget, and
  goes through the same review queue, dated schedule block and release gate. Declining or
  withdrawing deletes the widget. The reviewer opens the page in a new tab; it is never framed in
  the dashboard. New column `content_requests.widget_id`. Requested by @demesiooliveira.

- **Slides: a video element** (#794). A clip from the library placed and sized like a photo, with
  the same fit and corner radius; muted, looping, autoplaying. At most two videos per slide,
  background included (one hardware decoder each on a Pi or Android stick).

- **Slides: photos and videos play offline on the web player** (#795). A slide's media was never in
  any offline cache, so with the network gone the words stayed up over empty boxes. The playlist
  now lists each slide's media, the web player pins it, and the slide frame asks its parent for
  the files from cache. Widget render epoch 3, service worker v32. Android, native and Tizen follow
  separately.

- **Data sources: what a sync changed** (#790, #799). The card shows **Last changed** next to Last
  sync, and **Sync now** says whether the data changed and which variables. A slide bound to a
  source reloads only when the data changes; when one reloads on every sync, the response carries
  something that moves on every call (a timestamp, a request id), and this names it. Reported by
  @olchinga-de.

### Fixed

- **Web player: a data-source slide in a layout zone no longer blanks or restarts the zone** (#790,
  #791). A new widget revision re-ran the zone: it emptied, went black until the slide parsed, and
  a multi-item zone jumped back to its first item. The new slide is now built hidden over the old
  one and swapped on load, keeping the rotation. Reported by @olchinga-de.

- **Web player: a paired screen that boots offline shows "Connecting", not the setup form**
  (#793). After a network drop and a browser reload, a paired screen with nothing cached came back
  on "Server URL / Connect", inviting a re-pair. The form now returns only when the server
  un-pairs the display. Reported by a customer evaluating ScreenTinker on LG panels.

- **Screens no longer appear twice on the Displays page** (#788, #789). Two heartbeats in the same
  second gave a screen two "latest" telemetry rows, and the duplicates pushed real screens off the
  100-screen page. The latest row is now picked with a tie-break (lib/latest-row.js), in the
  device list, the mesh projection and threshold alerts; 92 ms to 2 ms on a production copy.
  Reported by @bold-media-group.

- **Backups no longer use the host's sqlite3 tool on the live database.** `scripts/backup.sh`,
  `scripts/upgrade.sh` and the instance updater now snapshot and check the database through the
  server's own SQLite (new `scripts/db-tool.js`), and fall back to `sqlite3` only when node cannot
  load the driver. The sqlite3 package on Ubuntu 24.04 (3.45.1) predates SQLite's fix for the
  WAL-reset bug (3.51.3), which can corrupt a WAL database when a second process joins it while the
  server writes and checkpoints. The hosted service's database was damaged twice in nine days, both
  times during the nightly backup. `backup.sh` also verifies each snapshot and discards one that
  fails, so a bad copy is never counted as a backup.

- **LG webOS: the .ipk a panel downloads is the version it was promised.** `/webos/version.json`
  reported this server's version for whatever `.ipk` happened to be found first, and an older copy
  left in the data directory won that search. On the hosted service a 2.5.1 `ScreenTinker.ipk` was
  published as 3.1.2, so every panel that self-updated downloaded a package older than the one it
  ran and the install failed. The server now reads the app id and version out of each candidate
  file, serves the newest one of the right id, and `version.json` says what is actually inside it
  (`versions` carries each build's own version; the shell compares itself against its own entry).
  A file carrying the other build's id is never served under this name.

- **LG webOS: release .ipk packaged by LG's own tool, and checked before it ships.** Releases are
  now packaged with `ares-package` (pinned in CI, not minified), so the archive is exactly what
  LG's tooling writes. The script's own packager, for machines without the tool, now writes the
  same shape (plain `ar` member names, LG's control field names, no `./` prefixes). Either way the
  build unpacks and verifies its output - ids, versions, layout, stamps - and fails rather than
  publishing a package that would not install.

- **Web player: cold boot with the link up and the internet down comes up from cache.** The
  shell's network-first fetch waited for the network to fail, which with the cable out is
  immediate but with the WAN down behind a live router is the TV's TCP timeout - a minute or more
  of black screen, or the browser's own "check network connection" page. The worker now gives the
  network 8 s and then serves the cached shell when it has one (and still waits the network out
  when it has nothing to fall back on). Shell cache bumped to v33.

## 3.1.2

### Added

- **Visitor audio guide: narration on visitors' phones, in sync with the screen.** In a video's
  edit dialog, add an audio track per language (optional `.vtt` captions) and turn on **Show audio
  guide QR on screen**. Visitors scan the QR, pick a language and hear the narration in sync with the
  video, with captions; joining mid-video catches up automatically. It is a web page, not an app, and
  needs view-only access enabled on the screen. Phones must keep the page open with the screen on
  (iOS pauses web audio when locked). Narration files stay on the server's local disk: they are not
  moved to cloud storage and are not restored by an organization import. The view payload poll now
  has its own rate-limit bucket and a lite mode, for venues with many phones behind one IP.

- **Renewal reminders for comped / PO-billed accounts.** An account billed by invoice or PO has no
  Stripe subscription, so nothing warned anyone its renewal was coming up. A platform admin can now
  set a renewal date on such an account (`renewal_at`, via the "assign plan" API), and ScreenTinker
  emails a reminder at 90, 60, 30 and 7 days before, to the account with every platform admin CC'd
  (plus `RENEWAL_CC` if set). One reminder per band; moving the date re-arms the later ones; an
  account that opted out of mail still reaches the admins. Hosted-only, and a no-op for any account
  without a renewal date, so self-serve and trial accounts are unaffected. Email now supports CC.

- **Slide shapes for LED strips and matrices, and an LED grid in the editor.** New shapes 8:1, 1:8,
  16:1 and 1:16, plus **Custom** (any whole numbers from 1 to 99, such as 24:5). Turn on **LED grid**
  next to the shape to draw the panel's LEDs over the canvas, so you can see which LEDs each line of
  text lands on: type the size (for example 128 × 8), or pick one of your LED screens under **Match a
  screen** to set both the grid and the shape from that panel. The grid is only a drawing aid; the
  screen still renders at its own size. Tall shapes (1:4, 1:8, 1:16) now fit the editor's height
  instead of running off the page.

- **A feedback loop for hosted ScreenTinker.** Accounts are asked for a 1-5 rating and a comment at
  the moments that explain the funnel: their first screen paired, a week into a trial, a trial that
  ended unpaid ("what stopped you?", with reasons to tick), a cancellation ("what made you leave?")
  and a few days after paying. Each moment is asked about once, at most one question every three
  days, never to a platform admin or a support session, and "Send feedback" is in the sidebar. A trial
  that lapsed or a subscription that was cancelled also gets one follow-up email a day later; its 1-5
  links open a short page and nothing is saved until Send (mail scanners open every link).
  Platform admins get a daily digest at 15:00 UTC (every new answer with what that account did,
  the funnel, the top reasons) by email, and optionally on Discord (`FEEDBACK_DISCORD_WEBHOOK`).
  Platform > Overview shows the last 30 days next to the trial-to-paid funnel, with a CSV export.
  Self-hosted servers ask and record nothing. Follow-up emails need `HOSTED_INSTANCE=true`, a mail
  transport and `APP_URL`, like the trial emails.

### Fixed

- **LG webOS: the install page sent SI servers to the wrong file.** A panel in Local application
  launch mode upgrades its one Local app (`com.lg.app.signage`) from the SI server address and refuses
  any other package with "failed to upgrade IPK", but `/webos` and the LG guide said to point the SI
  server at `ScreenTinker.ipk`. They now give the exact SI Server Settings for Local mode: Fully
  Qualified Domain Name on, the address `https://<your-server>/webos/com.lg.app.signage.ipk` (the
  plain http address redirects, which a panel may not follow), Auto Set off, Local Application
  Upgrade from Remote. Reported from a real panel by a customer evaluating ScreenTinker.
- **Changing your password now also closes the other browsers' open dashboards at once.** Since 3.0
  a new password (and a reset, "Sign out everywhere else", or a 2FA or passkey change) ended every
  other session on its next request, but an open dashboard tab makes no request: it kept receiving
  live screen status and screenshots until it happened to reconnect. Those connections are now closed
  the moment the sessions end, and the closed tab goes to the sign-in page. The tab you changed the
  password in stays signed in and reconnects by itself.
- **Android: Wi-Fi networks added from the dashboard survive a reboot** (#720, thanks @arminfauland).
  Android numbers its saved networks afresh at every boot, and the player used that number as the
  network's identity, so after a restart its networks could read as "set up on the screen by hand",
  and a removal could hit a different network. Networks are now recognized by name and security. With
  location switched off on Android 10 and newer, where Android hides the saved list even from a device
  owner, the player changes and removes nothing until it can see the list again.
- A playlist update no longer blanks every zone of a layout on Android, the web player and the
  Pi/Windows player. Any change re-rendered all of them, and a weather widget's data refresh
  changes it every few minutes, so a camera or video in another zone reconnected and the screen went
  black each time. Only the zones whose own items changed re-render now; a layout change still
  rebuilds them all. On the Pi/Windows player a duration-only edit in a layout zone now takes effect
  (it was ignored before), and a camera that does reconnect keeps showing the previous picture until
  its first real frame (up to 8 seconds) instead of switching to black after 1.5 seconds. On the web
  player a dwell edit takes effect at the zone's next item without restarting it; on Android, a new
  schedule, dwell, fit or mute on a zone item re-renders just that zone.

- **Self-hosted: no more multi-second stalls on a large play history** (#776). When a screen
  reconnected, repairing its plays left open by an outage read every later play that screen had ever
  logged (16 seconds or more on a 35-million-row database, one screen after another during a
  reconnect wave). It now looks up only the one play it needs, and counting open plays at boot no
  longer scans the whole table. On a test database the repair went from 780 ms to under 1 ms, with
  exactly the same rows closed.
- **A screen sending heartbeats far too fast can no longer flood the server or the dashboard**
  (#777). Old Android players (1.9.0) could send about 20 a second, and each one wrote to the
  database and pushed an update to every open dashboard. A screen's heartbeat is still counted every
  time, so it never shows as offline, but the database writes and dashboard updates now happen at
  most once every 5 seconds per screen (`HEARTBEAT_MIN_INTERVAL_MS`, `0` turns it off). Normal
  players send one every 15 seconds and are not affected. A screen that floods is named once a
  minute in the server log; updating it from `/download` is the real fix.

- **Pi/Windows player: no black flash between slides or web pages in a zone** (#780, reported by
  @WirAGDD). The next page was shown as soon as it had loaded, before it had drawn anything, and the
  previous one was removed in the same frame, so the zone showed black for a moment on every switch
  between published slides. The player now waits for the page's first paint (its fonts and images,
  then a drawn frame) and keeps the previous item underneath for a quarter second. Images were never
  affected.

### Contributors

- @arminfauland: Wi-Fi networks on Android now survive a reboot and an unreadable saved list (#775).
  1 of the 11 commits in this release.
- @bold-media-group: diagnosed both self-hosted performance problems on a 250-screen install, with
  measurements, a reproduction, and the query fix that shipped for #776 (#776, #777).
- @WirAGDD: reported the native player's black flash between slides, with the comparison against
  plain images that pinned down the cause (#780).

## 3.1.1

A fix release: Stretch and Fill on full-screen screens, disabled items you can see, uploads that
land in the right zone, a clock that fits its zone, and slides that can fill theirs. Thanks to
@BaltasarParreira for the full-screen fit report. Upgrading from 3.1.0 needs no extra steps.

### Upgrade notes

- **The full-screen fit fix needs this release's Android APK** on Android screens; stage it for
  over-the-air updates. The web player gets it with the server.
- Widget pages are re-rendered once after the upgrade (render epoch 2), so every screen reloads its
  widgets a single time.

### Fixed

- A playlist item set to Stretch or Fill now plays that way on a full-screen screen (one with no
  layout) on Android and the web player. Both used to letterbox every image and video there, so
  short images kept black bars whatever the setting said; layout zones, Tizen and the Pi/Windows
  player already honoured it. Transitions are framed to match. The playlist's bulk Fit menu now
  reads "Set fit…" instead of snapping back to a placeholder that also said "Fit", and an item
  with its own fit shows it as a badge. Reported by @BaltasarParreira (#769).
- Content added without picking a zone now goes into the playlist's default zone, or, when it has
  none, the layout's main zone by name ("Main"), instead of being saved with no zone and shown as
  "Main zone (Main)". This applies to uploads from the Manager app, the dashboard and the API alike,
  and works when the layout is set on the screen rather than on its playlist. A playlist shared by
  screens with different layouts, and a video wall's playlist, still add items with no zone, which
  play in each screen's main zone as before. Items already in a playlist don't move.
- A screen's Playlist tab now shows disabled items. A disabled item is kept in the playlist but not
  published, so it never reaches the screen, and the tab used to draw it like any other item, so a
  screen showing one photo out of nine looked broken with nothing to explain it. Disabled items are
  now faded with a "Disabled" badge and an Enable button.
- The clock widget now fits its zone. Its font size was a fixed number, so a 12-hour clock with
  seconds in a small corner zone wrapped "AM" onto a second line that the zone cut off. The time and
  date now stay on one line and shrink together until they fit, and never grow past the size set.

### Added

- **Fill the zone**, for slide templates (like the weather forecast cards). A slide keeps its
  designed shape, so in a zone of a different shape it was letterboxed with black bars. With Fill
  the zone turned on in the widget's settings, it stretches to cover the whole zone: text keeps its
  size and only the spacing and backgrounds stretch, so nothing runs off. It's off by default,
  because a design with a photo background would have the photo cropped.

### Security

- `minimatch` (used by `archiver` through `readdir-glob`) is pinned to 11.0.3 for a denial-of-service
  advisory (GHSA-g3hv-75wg-m249). ScreenTinker never globs with it, so it was not reachable.

## 3.1.0

Per-device Wi-Fi for Android screens, three new families of embedded displays (Seeed XIAO LED
controllers, an RGB565 LCD and 4-level grayscale e-paper), weather and clocks that follow the screen
they are on, Fail2ban-ready logging, and web players that keep playing offline on screens with
little storage. Upgrading from 3.0.x needs no extra steps; read the upgrade notes if you put
ScreenTinker behind a reverse proxy and want to use Wi-Fi networks.

### Upgrade notes

- **Wi-Fi networks need HTTPS all the way to the server.** The server refuses to store or send a
  Wi-Fi password over a connection it can't see is encrypted. Behind a reverse proxy that ends TLS
  (nginx, Caddy, a load balancer), the proxy must send `X-Forwarded-Proto: https`, and it must reach
  the server from an address `trustedProxies` accepts (loopback, link-local or a private range by
  default). The refusal message names the fix. See `docs/wifi-networks.md`; `WIFI_ALLOW_INSECURE=1`
  turns the check off and says so at every boot.
- **Screens need this release's Android APK to use Wi-Fi networks.** The section only appears on a
  screen whose player says it supports them, so stage the 3.1.0 APK for over-the-air updates.

### Now in the app stores

- **ScreenTinker Manager for Android** is live on Google Play:
  https://play.google.com/store/apps/details?id=com.screentinker.manager
- **ScreenTinker for Roku** is live in the Roku Channel Store:
  https://channelstore.roku.com/details/98fb89abc05a84cc78520fdc14e8fd79:ef71cd8aff14d28478d2a5c1c02cfc63/screentinker
- **ScreenTinker on Amazon** is live for both **Fire TV (Fire OS)** and **Vega OS**:
  https://www.amazon.com/dp/B0HM6M17S8 (Fire OS) · https://www.amazon.com/dp/B0HLK3PCPG (Vega OS)
- **ScreenTinker for e-ink** is live in the Seeed Studio Sticky Playground:
  https://www.seeedstudio.com/sticky/playground/screentinker/

### Added

- **Per-device Wi-Fi networks for Android screens** (#755, by @arminfauland; closes #720). A screen
  whose player supports it gets a **Wi-Fi networks** section on its Controls tab: add, edit or remove
  networks (SSID, open / WPA2 / WPA3, hidden, priority), and the screen receives the list at once and
  on every reconnect. Each network then shows what the player did with it: applied, suggested,
  deferred, unsupported or failed, with the reason. Passwords are stored encrypted and never shown
  back, the endpoint takes dashboard sign-ins only (API tokens and MCP get a 401), and a change that
  would leave a screen with no working network is guarded. On players that can only suggest networks
  to Android, the section says "Suggested, not enforced". See `docs/wifi-networks.md`.

- **Seeed Studio XIAO Smart RGB LED strip and matrix controllers (`seeed-xiao-led`)** (#758, by
  @renebohne). The embedded renderer drives WS2812B / SK6812 strips and 2D matrices from a XIAO
  ESP32-C6, ESP32-S3 or ESP32-C3 with raw 24-bit RGB frames and no dithering. The controller reports
  its own size when it pairs (5×1, 32×8, 64×64 and so on, up to 512 a side and 16,384 pixels) and
  keeps it when the dashboard changes other settings. The device page shows a `24-Bit RGB` badge,
  hides the e-paper dithering choice, and previews the frame as a JPEG.

- **Fail2ban-ready security logging** (#663, by @gainskills). Failed sign-ins (unknown account,
  wrong password, locked account, bad TOTP or recovery code) are logged as one
  `[security] auth_failure` line with the client's IP and no account names or credentials, ready for
  the included Fail2ban filter and jail. `ACCESS_LOG=true` adds a structured access log (IP, method,
  route template, status, duration). Untrusted text can no longer forge a log line, and the scripts
  folder now has nginx, Caddy, Cloudflare Tunnel, logrotate and Fail2ban templates. See
  `docs/operations.md`.

- **Elecrow CrowPanel 4.3" RGB LCD display support (`elecrow-crowpanel-43`)** (#762, by @renebohne). The embedded renderer
  now supports the 480×272 Elecrow CrowPanel 4.3" HMI display running on the ESP32-S3. Frames are
  streamed as raw 16-bit RGB565 (`16bit-rgb565`, 2 bytes per pixel in little-endian R5G6B5 order,
  matching the ESP32-S3 LCD peripheral), with dithering disabled and an automatic `16-Bit RGB565`
  badge in the dashboard. Dashboard Live Previews via `?format=jpeg` or `?format=png` encode the
  16-bit raster into standard web images, and the `rgb565` alias is normalized across the API and
  dashboard views.

- **4:1 and 1:4 slide aspect ratio presets for ticker banners and ultrawide displays** (#762, by @renebohne). Slides can
  now be authored in 4:1 (1920×480) horizontal banner and 1:4 (480×1920) vertical pillar presets,
  allowing seamless typography and content scaling on LED matrix strips, shelf-edge tickers, and
  specialized signage displays.

- **Single-item image fit modes (`cover`, `contain`, `fill`), background color compositing, and
  dashboard orientation support for embedded displays** (#748, by @renebohne). Single-item image renders on `/api/embedded/render`
  now honor playlist item `fit_mode` (`cover`, `contain`, `fill`) and composite transparent PNGs or
  letterboxed `contain` frames onto the effective `background_color` (zone background when a 1-zone
  layout is assigned, else `device.background_color`, defaulting to `#000000`). Changing `fit_mode`,
  `background_color`, `orientation`, `colorDepth`, or `dither` invalidates the render cache key and
  triggers `X-ST-Refresh-Mode: full`. Saving a changed **Orientation** on an embedded device's
  Settings page now persists `screen_profile.orientation` and clears `reported_orientation` so
  operators can set a panel's orientation from the dashboard when the firmware does not override it
  on every poll.

- **Dynamic color modes for Seeed reTerminal E-Series embedded devices: 1-bit mono and 4-level
  grayscale (Gray4)** (#748, by @renebohne). The reTerminal Sticky and E1001 profiles now declare
  `supportedColorModes: ['1bit', 'gray4']`, and the dashboard's device settings offer a Color Mode
  selector for them (with a color-mode badge in the device header). A new `packGray4`
  postprocessing pipeline quantizes frames to 4 gray levels (BT.601, Floyd-Steinberg dithering) and
  packs them 2 bits per pixel, MSB-first — bit-exact with the MCU firmware's rotation/test vectors
  — and `/api/embedded/render` emits `X-ST-Color-Mode` on both 200 and 304 responses so the
  firmware validates the payload format. Switching modes changes the render cache key, so devices
  re-download immediately. Profiles reject Gray4 frames whose width is not divisible by 4, and a
  stored `colorDepth` that the device's preset does not support falls back to the preset default
  (e.g. after switching a screen from Sticky to E1002).

- **Server refresh-mode hinting (`X-ST-Refresh-Mode`) for partial-refresh e-paper** (#748, by
  @renebohne). The render
  endpoint advises `full` on first render, cold boots (missing `If-None-Match`), playlist item/scene
  transitions, and layout changes, and `partial` for incremental widget updates on
  partial-refresh-capable devices (Sticky, E1001, E1003); a new per-device "Refresh Behavior"
  setting (`smart_partial` vs `always_full`) can force `full` always. The firmware honors `full` by
  clearing its 6:1 ghosting-mitigation cadence. The hinting state is in-memory and bounded (24 h TTL
  + LRU cap), and fails safe across multi-instance deployments (a worker that has not seen a device
  advises `full`).

- **Weather, clock and radar widgets can follow the screen they are on.** A weather widget used
  to show only the place typed into it, so one widget could not serve screens in different towns,
  and moving a screen in Device Info changed nothing. Set the weather widget's Location to "The
  screen's location", or tick "Use the screen's time zone" on a clock, and each screen shows its own
  place or local time from Device Info. A screen with no location set falls back to the widget's own
  setting. This works on every player already in the field: no app update is needed.

- **A Weather radar widget.** An animated rain radar for the last two hours on a dark (or light) map
  with state and country lines, lakes and city names, centred on the screen's location or on a
  latitude and longitude you pin. Pair it with a playlist condition ("weather is rain") to show it
  only when it is raining. Radar frames come from RainViewer; the map is built in (Natural Earth,
  public domain), so it needs no map account, or you can point it at your own map tiles.

- **The MCP server can read and write a screen's tags, location and Device Info settings** (#732,
  requested by a customer rolling out a large fleet). `list_displays` and `get_display` now return
  each screen's tags, location and notes (and `get_display` its orientation, background colour,
  default content, nightly reboot time and OTA/pre-release flags); `list_displays` takes a `tag`
  filter; and a new `update_display_settings` tool writes all of those — the same fields as the
  Device Info tab's Save Settings button. An AI assistant can now organise and configure a fleet by
  tag and location instead of editing each screen in the dashboard.

- **A workspace admin can mark a playlist as admin-only** (#714). Open the playlist and use
  "Lock to admins": members with the editor (content manager) role can still see it, but can no
  longer rename it, add or remove items, reorder it, publish or delete it — while every other
  playlist stays editable for them. They can still assign a locked playlist to screens (that uses
  it, it does not change it). The lock is enforced on the server, not just hidden in the
  dashboard, so an API call cannot work around it; only a workspace admin (or an organization or
  platform admin) can set or clear it. An admin-only playlist is marked with a lock badge in the
  playlist list.

- **An LG webOS package for Local application launch mode: `com.lg.app.signage.ipk`.** A panel set
  to Local mode installs only a package with the id `com.lg.app.signage`, under that file name,
  from the `application/` folder of a USB stick (Server Settings: Application Launch Mode Local,
  type IPK, Local Application Upgrade from USB). `ScreenTinker.ipk` could not be installed that way.
  The release, `/webos`, `/download` and `scripts/upgrade.sh` now carry both builds, and
  `webos/build-ipk.sh --app-id com.lg.app.signage` builds it. The install steps were worked out on
  real LG panels by a customer evaluating ScreenTinker. `ScreenTinker.ipk` is unchanged, so panels
  already running it keep updating from it.

- **A per-screen "Mains powered (ignore battery)" override** (#724). Some commercial TV boards report
  a battery that is not there, pinned at a fixed level such as a permanent "42%, charging", which the
  player's own presence check cannot catch because the board lies about having a battery at all.
  Turning this on for a screen makes the server blank its battery reading when telemetry arrives, so
  the panel reads as mains everywhere — the dashboard and the battery alerts — whatever the board
  claims. Off by default; honest mains boards are already handled and need no switch.

### Fixed

- **A 12-hour clock no longer shows 12 o'clock as "00" in a 24-hour locale.** At 12:38 PM the clock
  widget and live clocks in slides showed "00:38:22 pm" on a Raspberry Pi whose locale was en-GB (the
  Pi installer's default). Browsers before ICU 76 read `hour12: true` as a 0-11 clock in locales
  that default to 24-hour time (en-GB, German, French, Japanese and others). The clock now asks for
  1-12 explicitly where that happens, and still works on players too old to understand it.

- **Web players on screens with little storage keep playing when the network drops (LG webOS,
  Tizen, BrightSign and browsers).** Reported by a customer evaluating ScreenTinker on LG webOS
  panels: with the network unplugged the video paused, then the screen went black, both in the
  webOS app and with Play via URL.
  - **Cause:** the offline cache downloads large files in pieces and then joined them into a second
    copy, so a moment of every download needed twice the file's size. On a panel with a small
    browser storage quota the join failed, quietly, every time. Nothing was ever cached and the
    video streamed from the server, so it looked fine until the network went.
  - **Fix:** the pieces are now the stored copy, so the cache needs the file's size once. Cached
    video is served without reading the whole file into memory on every seek. The player also asks
    the browser for persistent storage, so the cache is less likely to be cleared under pressure.
  - **New, Offline cache on the device page:** each web player reports how many of its files would
    play offline, the bytes, its browser storage quota and the last error that stopped the cache
    filling (for example `QuotaExceededError`). A screen that would go dark without its network is
    now visible before the network goes.
- **An embedded screen profile can no longer ask for an oversized render.** A profile is operator
  JSON, and one could switch off the size cap for LED controllers (`parameterizedDimensions: false`)
  or skip it with no preset, up to 10000×10000: about 400 MB of server memory per render. Every
  profile is now held to a 4K panel (4096 per side, 3840×2160 pixels in all), and LED or raw-RGB888
  output to 512 per side and 16,384 pixels, decided by the preset rather than the profile. The
  largest real panel (reTerminal E1003, 1872×1404) is well inside it. Found reviewing #758.

- **Screen share and the meeting-room code now reach the Raspberry Pi, Windows and macOS players.**
  The native player handled `device:screenshare-start/stop/code` but its connection never subscribed
  to them, so ticking "show the meeting-room code" put nothing on the screen and a share never
  appeared. A test now fails if the player handles an event it does not subscribe to.
- **The native player's settings menu can be clicked over a fisheye camera.** With mouse/touch
  steering on, the camera's drag handler took every press under the menu (Qt Quick offers a press to
  pointer handlers below before the buttons above), so neither the dashboard's remote clicks nor a
  real mouse could press Close or any menu item. Steering pauses while the menu is open.
- **Playlist durations no longer redraw the page on every click.** Stepping an item's duration up
  or down used to save, record a history entry, and rebuild the whole playlist view on each click,
  so the input lost focus mid-adjustment. It now saves once the clicking stops (or on Enter / leaving
  the field) and updates in place. Thanks to Jay for the report on Discord.
- **Version history keeps bursts of the same edit as one revision.** Repeated saves of the same
  edit by the same person within two minutes fold into one revision, still attributed to them, so
  a run of small tweaks no longer pushes older history out of the 20 kept per item.
  `REVISION_COALESCE_SEC` tunes the window (`0` turns it off).
- **A fisheye camera on the native player zooms with the mouse wheel.** With "Let people move it
  by touch on the screen" on, a mouse could already drag the view and double-click it back, but
  only a pinch could zoom. One wheel notch now zooms 15% (up = in).
- **A layout zone with more than one widget now rotates on the native Raspberry Pi and Windows
  players.** A zone holding, say, a weather widget and a radar stayed on the first widget for ever:
  the player took the widget for a video and waited for it to end. Widgets now move on after their
  duration, like images. Full-screen playlists were not affected.

- **The native Raspberry Pi player no longer leaves the mouse pointer over the sign in Desktop
  mode.** A Pi running the full desktop (labwc) showed the arrow on top of the content, because
  only Lite mode hid it. The player now hides the pointer after 3 seconds without movement and
  shows it again as soon as someone moves the mouse, so a technician or a visitor on an interactive
  page can still see where it is. The macOS player follows the same rule (it used to hide the
  pointer permanently).

- **A web player in a multi-zone layout now applies a published change to a zone without a manual
  reload** (#725, reported from the field with a nested slide deck). Editing and publishing a slide
  (or adding or removing an item) in one zone of a multi-zone layout updated the player's playlist
  but did not reach the screen: the player kept rotating the old content until someone pressed
  Reload Player. The live-update handler re-rendered only the item playing full screen or the single
  "anchor" zone, so a change confined to another zone was missed. It now rebuilds the zone stage from
  the new playlist whenever a multi-zone layout receives a real change, the same result Reload Player
  produced. The edit still had to be a genuine content change; duration, mute and caption tweaks were
  already synced in place and are unaffected.

- **The settings PIN now shows on the dashboard for web players** (#731, reported from the field on
  a self-hosted instance). The web player (and the LG webOS panel and iOS app, which embed it) asks
  for the settings PIN before it will unpair at the screen, but the Device Info card that shows and
  resets that PIN was only rendered for Android and the native Pi/Windows/Mac players. A web screen
  therefore enforced a PIN that could not be seen or rotated anywhere in the dashboard. The PIN card
  now renders for the web player family as well; Android, native, Samsung Tizen, BrightSign and Roku
  are unchanged.

- **A YouTube video on a video wall or a synced group no longer restarts on the follower screens**
  (#729, reported from the field on a two-TV wall). The leader runs the playlist and the followers
  take their place from it, but a YouTube item on a follower advanced itself when it ended, or when
  its fallback timer fired (about every ten seconds on a muted, cropped screen whose reported
  duration comes back as zero), diverged from the leader, and was snapped back, which looked exactly
  like the video restarting. A YouTube item now follows the shared clock the way an uploaded video
  already did. Note: YouTube is still not frame-synced across a wall (the screens play it in rough
  step); an uploaded video file is the one to use for a frame-exact spanned wall.
- **A help tip no longer clips inside the device page's tab bar on mobile** (#721). That bar is a
  horizontal scroll container, which cut off a tip that opened above a tab; the tip now renders above
  the container so it is fully visible.
- **The webOS app defaults to screentinker.com and recovers from a stalled player load instead of a
  black screen** (#728). A fresh panel now plays with no server address typed in (a value entered on
  the remote, or shipped in `config.json`, still wins, and Back still opens setup). And when the
  player frame does not come up, because the panel booted or woke from standby before its network
  was ready, so LG shows its "CHECK NETWORK CONNECTION" error or the frame stays black, the app now
  retries with backoff and shows a "Connecting to the server…" screen until it loads, rather than
  sitting dark until someone presses RETRY.
- **The webOS app shows the player instead of "connection to server is unstable"** (#715, reported
  by @0xf800). The app runs the web player in an iframe at `/player?host=webos`, and the server
  answered `/player` with `X-Frame-Options: SAMEORIGIN`; the app is a different origin than the
  server, so webOS refused to render the frame even though `/player` opened fine in the panel's own
  browser. The server now drops that header (and relaxes `frame-ancestors`) only for a `/player`
  request carrying `host=webos`, the same way it already does for a BrightSign player host. An
  ordinary `/player` still refuses to be framed.
- **The webOS app now updates itself when the server publishes a newer build.** The six-hourly
  check asked for a capability named `system.update`, but the app announces `system.self_update`,
  so the check always stopped before downloading anything. It only applies to builds with LG's
  SCAP library in `webos/vendor/`; the CI-built packages have no SCAP and update the way they were
  installed. Each build now updates from its own file, which `/webos/version.json` lists under `files`.

### Security

- **Two denial-of-service fixes in server dependencies** (#738): multer 2.5.0 (a pending upload
  filter after the request was torn down) and body-parser 2.4.0 (trailing bytes after a compressed
  request body). Lockfile-only; `npm ci` picks them up.
- **The webOS app accepts only `http:` and `https:` server URLs** (#739). Anything else typed into the
  server field, or left in its storage, is refused before it reaches the player frame, instead of
  being coerced into an `http://` string.

### Contributors

- @renebohne: three families of embedded displays, the Seeed XIAO LED controllers, the CrowPanel RGB
  LCD and Gray4 e-paper, plus 4:1 / 1:4 slides and partial-refresh hinting (#748, #758, #762), and
  the flaky-test report (#763). 3 of the 39 commits in this release.
- @arminfauland: per-device Wi-Fi networks for Android (#755) and its proxy documentation (#759).
  2 of the 39 commits in this release.
- @gainskills: Fail2ban-ready security logging and the deployment templates (#663). 1 of the 39
  commits in this release.
- Thanks to the customer whose offline-playback report from LG webOS panels found the
  storage-quota bug behind #757.

### Sponsors

Thank you to @Semetra22 and @hapishyguy for sponsoring ScreenTinker on GitHub Sponsors, and to everyone
who sponsors privately.

## 3.0.3

### Security: upgrade Node.js

- **The Docker image runs Node.js 22.23.4** (#716), the [October 2026 Node.js security
  release](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases). Node 22.23.3
  and earlier are exposed to CVE-2026-111497, an out-of-bounds write in the Brotli decoder that
  allows remote code execution. ScreenTinker reaches it without signing in: the server accepts
  Brotli-compressed request bodies, and it also decodes Brotli responses from feeds and other URLs
  it fetches. The release also fixes TLS hostname checks that could be bypassed (CVE-2026-106069,
  CVE-2026-106072) and updates OpenSSL, undici and c-ares.
- **Native installs (Debian, Ubuntu, Raspberry Pi OS) need a Node upgrade, not just this release:**
  run `sudo apt-get update && sudo apt-get install --only-upgrade nodejs`, check `node -v` is
  22.23.4 or newer, then restart ScreenTinker. Upgrading ScreenTinker does not change the Node it
  runs on. Docker installs get the fix by pulling 3.0.3.
- **The Windows cache node installer bundles Node.js 22.23.4.**
- The server still starts on Node 22.14.0 or newer; the minimum was not raised, so a host that has
  not upgraded Node keeps running.

### Added

- **The dashboard in Danish (Dansk).** Pick it from the language menu. This is a first, machine-assisted
  translation of every dashboard string and still needs a native speaker's review; corrections are
  welcome. It also puts Danish in every list built from the dashboard's languages.

### Fixed

- **Testing a table hook works when its rows come from a field such as `{{body.items}}`.** The test sent an
  empty list, so it failed with "No rows in the body" before the dry run could report anything. It now
  sends one sample row, made from the table's own columns, where the hook reads its rows; still nothing
  is written.
- **Viewers no longer see buttons that only answer "Read-only access".** A workspace Viewer was
  offered create, edit and delete buttons on Templates ("Use…"), QR codes, Data Sources (Connect
  data, Sync Now, Edit, Delete), Kiosk, Widgets, Slides, Playlists, Layouts, Schedule, Triggers,
  Video Walls, the Designer's Publish and the dashboard's Add, and the server refused every one.
  Those pages now hide them and say the access is view-only. Alerts, Automation, Emergency feeds
  and Site caches, which need a workspace admin, hide their changes from editors too. What the
  server allows is unchanged.
- **Danish (and every other weather language) can be chosen for a Weather data source** (#667, reported by
  @djalfe). 3.0.2 shipped Danish weather words, but the form's language list was the dashboard's own,
  which has no Danish. It now lists every language the weather supports, each in its own name, and the
  label says **Weather language** instead of "Language for day names".
- **Test on a table hook no longer changes the table.** The test sends an empty list of rows, so
  testing a "Replace all rows" hook emptied the table without asking. A table hook's test is now a
  dry run that says what it would do; real calls to the hook are unchanged.
- **A "Switch screens back" hook now switches screens back.** It only released switches it had
  started itself, and it never starts any, so it did nothing. It now ends every automation switch
  on the screens in its scope, whichever hook or Zap started it, like the Zapier stop action.
- **End now on the Automation page.** A hook with alerts on screens or screens switched (after a
  test, say) shows **End now**, which ends them and leaves the hook on. Before, the only way was to
  switch the hook off and on again.
- **The Zapier note on the Automation page names the real settings.** It now says **Settings → API
  Tokens** and the scopes **Read & write** and **Full (incl. device commands)**.
- **A "Fire a trigger" hook reaches every player that can take it.** Browser, BrightSign, webOS,
  Vega, iPad and Mac screens handle a trigger relayed by the server, but the hook only sent it to
  Raspberry Pi and Windows screens and counted the rest as "LAN only". Android, Tizen and Roku
  screens are still counted that way.
- **The first Generate of a screen's trigger secret no longer asks "Rotate the shared secret?".**
  The warning is for replacing a secret, and now only shows when there is one.
- **"Open URL" kiosk buttons work on a screen.** They called `window.open()`, which a screen never
  honours (the page runs in the player's sandboxed frames, and a TV has no second window), so the
  button did nothing anywhere but Preview. The address now opens inside the kiosk page, full screen
  under a **Back** bar, in a frame sandboxed like the page itself; http(s) addresses only. A site
  that refuses to be shown inside another page stays blank, and the bar says so. The idle timeout
  closes it and returns to the buttons.
- **A kiosk page stays on screen until skipped.** Adding one sent duration 0, which the server
  stores as the 10 s default (0 is only kept for live streams), and the playlist editor sent no
  duration at all, so in a playlist with other items the page left after 10 s, even mid-use. New
  kiosk items get 43200 s (12 h, the longest duration kept); lower it in Duration if you want it to
  rotate. Items already in playlists keep their duration.
- **Saving a kiosk page updates the screens already showing it.** The save notified nobody and a
  screen keeps a widget it is showing mounted, so the change appeared only after a player restart.
- **The kiosk editor's address box no longer depends on the order you fill it in.** Typing the
  address before choosing **Go to page** stored it as an Open URL address, and the button did
  nothing. The address now follows the action when it changes.
- **Deleting a kiosk page no longer leaves a broken widget behind.** Its "Kiosk: …" widget stayed in
  playlists and the screen showed "Page not found". A page still in a playlist or schedule is now
  refused, naming where it is used; once nothing plays it, its widgets are deleted with it.
- **The kiosk editor's preview shows every row of buttons.** It drew the page at the preview box's
  own size, where the page's fixed paddings and text sizes pushed the lower rows out of view. It now
  draws it at 1920x1080 and scales it down, as it looks on a screen.
- **Menu Board's Logo, Background image and item Photo buttons work.** They opened the playlist's
  Add Content dialog, so the Logo field read "[object Object]" at once and Add did nothing. They now
  open the widget image picker (with upload), and the picked image is saved.
- **Renaming a data source's slug no longer silently empties its tags.** Every `{{ds:old.…}}` tag
  in slides and widgets, a menu board bound to the source and template widgets using it kept the
  old name and rendered blank. Saving a new slug now lists what uses it and, on OK, rewrites those
  tags to the new slug (live config and pending drafts). `GET /api/data-sources/:id/references` is
  new; `PUT /api/data-sources/:id` takes `rewrite_tags: true` and returns `rewritten`.
- **Data source slugs keep accented letters.** "Café menu" became `caf_menu`; it is now `cafe_menu`
  (é → e, ß → ss, and so on), for the automatic slug and a typed one.
- **A failed data source's status reads "Failed"**, not "Something went wrong."; the error itself
  stays in the box under it and is the pill's tooltip.
- **A long Source on a data source card (an .ics URL) is cut off with "…"** instead of overflowing
  the card and pushing Last sync out of view.
- **The Data Sources sidebar label is translated**, and the key-column hint shows the source's own
  slug instead of always `{{ds:menu.…}}`.
- **Social feed errors say what to do.** A Bluesky search reads "Bluesky only lets signed-in apps
  search posts…" instead of "403"; an unknown Bluesky account reads "No Bluesky account by that
  name." instead of "400: InvalidRequest"; an Instagram token that is expired or pasted wrong says
  to paste a new token instead of "400: Failed to decode". **Add a source** says a feed can have at
  most 10 sources instead of doing nothing.
- **A template widget in the playlist editor shows the template's thumbnail** instead of the generic
  widget icon.
- **The slide editor's Insert Variable list offers the keys each data source really has.** It listed
  the same six calendar keys for every source, so a tag picked for a Sheet, Weather or table source
  showed nothing. It now lists the keys from the source's last sync (as the Data Sources page does),
  and is no longer squeezed to "⚡ Ins▾" beside the text box.
- **Choosing "Not tracked" for a slide's QR code works.** The code kept the tracked short address;
  it now goes back to the link's own destination.
- **The slide editor warns when a QR code holds a private address.** A tracked link picked while the
  dashboard is open at localhost, a LAN address or a `.local` name scans to nothing on a visitor's
  phone. The QR codes page's warning now also covers IPv6 (`::1`, `fd00::/8`, link-local) and
  `.local` names; both pages use the same rule.
- **The room-sign and waste-collection deck templates are in the dashboard's language** instead of
  always German, and with no calendar connected they fill sample text rather than tags for made-up
  data sources (`testraum`, `abfall`) that showed as empty.
- **Renaming a slide deck renames its playlist** while the playlist still has the deck's old name. A
  playlist renamed on the Playlists page keeps its own name.
- **The toolbar's Add keeps the 40-element limit**, like paste. Elements past it showed in the editor
  and were dropped on save.
- **Undo works right after A.I. Generate**, even with nothing edited before it.
- **More of the slide editor is translated**: the QR code panel, the Slide tab, + New deck, Edit,
  Delete and ▶ Play entrance.
- **Reports' Export CSV downloads the file.** It opened a new tab that only said "Authentication
  required", because the link carried the sign-in token in the address, which the server does not
  read. The file is now fetched with the session and saved, like the uptime CSV.
- **Reports' Plays per Day labels each bar with its own day.** West of UTC every label was a day
  early. The default date range is now today and the 30 days before it in your own time zone (in
  the evening it could start a day late and end on tomorrow), and the range covers your whole days.
- **Reports' "Screen uptime by client" section is translated**, and the numbers over the Plays per
  Day bars are no longer printed on top of each other when they do not fit (hover a bar for its value).
- **A content request form's place picker shows which groups have no playlist yet** and does not
  let you pick them. Choosing one was only refused on Save.
- **Request dates in the content request inbox are shown in your own date format** instead of
  2026-10-21.
- **An offline alert set to 1440 minutes (a day) is sent.** The form allows 2 to 1440 minutes, but
  screens dark for more than a day were never looked at, so 1440 never fired and thresholds near it
  barely did.
- **The Alerts page's description mentions screen problems** (blank, frozen, wrong content, panel
  off) as well as offline and back online.

## 3.0.2

### Upgrade notes

- **Still on 2.x and your news ticker says "Feed unavailable"? Upgrade.** Before 3.0 the ticker read
  every feed through a third-party converter (rss2json), which rate-limits and refuses some valid
  feeds, so a ticker can work for a while and then stop. Since 3.0 your own server reads the feed;
  existing ticker widgets switch over by themselves.
- **Upgrading from 2.x: run the new upgrade script, and install `sqlite3` first.** The copy of
  `scripts/upgrade.sh` that runs is the one from the release you are leaving. Before 3.0.2 it stops
  silently right after "Backing up db" when the `sqlite3` tool is not installed, and the 2.x copy
  does not know that 3.0 needs Node 22. So:
  ```
  sudo apt install sqlite3
  git fetch --tags origin
  git show v3.0.2:scripts/upgrade.sh > /tmp/upgrade.sh
  APP_DIR=/path/to/screentinker bash /tmp/upgrade.sh
  ```
  The new script checks for local changes, `sqlite3` and Node before it changes anything, and
  offers to install what is missing.
- **RSS, cloud document and BI dashboard widgets with no saved colour were black and are now
  transparent.** Full screen they look the same, over the screen's background colour (black unless one
  is set). In a layout zone over other content, that content now shows through the widget. To keep a
  widget black, untick **Transparent** and pick black. A widget whose colour was already saved,
  including the #000000 the old picker saved, keeps that colour.

### Added

- **Eight user guides, each with a video** (screentinker.com/guides, #681, #690): getting started,
  content & playlists, scheduling, layouts & zones, groups & video walls, users & roles, white-label,
  and troubleshooting a screen. Written for whoever runs the screens, not for developers, with
  callouts where a self-hosted server differs. Each page embeds its walkthrough video.
- **Workspace admins can brand their own workspace** (#682). On an Enterprise plan, **Settings →
  White Label / Branding** now shows for org owners and admins and the workspace's own admins, not only
  the platform team, and the Enterprise check uses the organization owner's plan. Custom Domain and
  Custom CSS stay platform-admin only.
- **Several presenters at once on Android screens.** The Android player shows up to four screen
  shares tiled, like the web player. It follows the room's spotlight (one presenter full screen,
  the others kept connected) and plays only the chosen presenter's sound. The playlist comes back
  when the last presenter leaves. It declares `remote.screen_share_tiles`, so the server now gives
  Android screens more than one presenter when **several presenters** is on. Each share decodes
  separately, so four at once needs a player with four hardware video decoders.
- **A replica can connect out to its primary** (docs/scale-out.md, "A replica behind NAT"). Until
  now the primary had to reach the replica, so a replica behind a router needed port forwarding or
  a VPN. Now the primary mints an invite (**Servers → Create a replica invite**, with the
  workspaces chosen there) and the replica joins with it (**Copy a server this one can reach**, or
  `REPLICA_JOIN_CODE` at boot). The replica then keeps the connection open itself, and replication,
  the media cache and screens on the replica work over it unchanged. It's off unless the primary
  has `MESH_ALLOW_UPLINK` and the replica has `MESH_ACCEPT_ENROLLMENT`; the existing pairing is
  unchanged. Additive column `mesh_edges.dial_token` and table `mesh_invites`. `/api/status`
  `replica_of[]` gains `dial` (connected, last error) and `cache.videos`, and `scale_out.join`
  while `REPLICA_JOIN_CODE` is still joining (it retries until the primary answers). Open invites
  are listed under the button and can be cancelled; an invite stops working if the person who
  created it loses the right to share those workspaces.
- **Windows cache node** (server/packaging/windows). An installer that runs a replica as a Windows
  service on a studio PC, so its screens keep playing when the internet drops. Node is bundled.
  The installer asks for the main server's address, an invite, the shared secret, the cache size
  and the port; the PC then joins by itself. A status page shows whether it's connected, the last
  sync, cache use and the number of videos. Logs are kept in `C:\ProgramData\ScreenTinker\logs`.
  It can also be installed silently with switches. The service runs as LocalService, and its
  folders are open only to that account and to administrators. Built with NSIS (zlib licence).
- **ONVIF cameras** (docs/onvif-cameras.md). **Add content → ONVIF camera**:
  - Find cameras on the network, or type an address. Sign in, pick a stream, and add it as a live
    stream every RTSP-capable screen already plays.
  - The camera's snapshot becomes the thumbnail.
  - The item's Edit dialog can ask for a new snapshot or a new stream address, change the stored
    password and, on a PTZ camera, pan, tilt, zoom, go home and go to presets. A held arrow
    moves; the camera stops by itself if a stop is lost.
  - A hosted server reaches the cameras through a **screen on their network**: Android and the
    Raspberry Pi / Windows player relay three narrow operations (discovery, a SOAP request, a
    snapshot), private addresses only, size-capped. A self-hosted server can talk to them itself
    when `OUTBOUND_ALLOW_PRIVATE` / `OUTBOUND_ALLOW_HOSTS` opens the LAN.
  - The camera password is stored encrypted and never sent back to a browser.
  - Works with WS-Security and HTTP Digest, Media and Media2, and cameras with the wrong clock.
  - Additive columns `content.onvif` and `content.onvif_secret`. New player capability
    `onvif.bridge`.
- **Weather in your language** (#667, requested by @djalfe). A Weather data source's language now
  translates the weather conditions ("Mainly clear") and the template's words ("Feels like",
  "Humidity", "Today", "Updated", the chance of precipitation), not only the day names. Language
  files on the server cover Danish, Dutch, English, French, German, Hindi, Italian, Japanese,
  Portuguese, Simplified Chinese and Spanish. Any other language falls back to English, and a data
  source with no language set looks exactly as before. The data source gains `label_*` fields and
  `day0_precip_text`. The **Weather forecast** template 1.1.0 (needs server 3.0.2) and **Weather —
  animated** 1.1.0 use them; the animated one falls back to English on an older server.

- **Portuguese (Brazil) and Spanish are fully translated.** The dashboard's pt-BR went from about
  half translated to complete, with one vocabulary throughout (#661, by @lucianocosta), and Spanish
  now covers every string (#668, by @neorai).
- **A default zone for a playlist.** Under the playlist's **Layout**, pick the zone that **new** items
  go to when they're added without one (from the Manager app, the API, Make a sign, content requests,
  agency uploads, cloud folders...). It replaces the layout's main zone for that playlist's new items
  only, so playlists sharing a layout can each send new items to a different zone. **Existing items
  never move**: the zone is saved on each item as it's added, so items already in the playlist, and
  ones added before a later change, stay where they are. Additive column `playlists.default_zone_id`.
- **Status screen on the Raspberry Pi player**: a small SPI panel (ILI9341 2.4", 240x320, e.g. the
  HiLetgo module) next to the main display shows online, offline or pairing (with the pairing code),
  what's playing, the server, IP and Wi-Fi signal, temperature, disk, RAM and the last warning or
  error. Likely causes turn amber or red. `sudo screentinker-pi status-display enable` prints the
  wiring and sets up the kernel's fbtft driver; `test` draws colour bands to check it. Any fbtft panel
  works. Suggested by ScallionShot3689 on r/digitalsignage.
- **A background colour for a playlist** (#660). Set it next to the playback order. It's painted
  behind everything the playlist shows and replaces each screen's own background colour while that
  playlist plays. Leave **Screen's colour** ticked to keep each screen's own. Like the playback
  order, it reaches screens when you publish. Additive columns `playlists.background_color` and
  `published_background_color`.
- **Transparent background on a playlist item** (#660): a tick on a widget or HTML bundle row draws
  that item see-through, whatever colour the widget itself sets, so the playlist, screen or zone
  colour shows behind it. Players ask for it with `transparent=1` on the render URL; a player too
  old to send it shows the item as before. A web page inside a URL widget, YouTube, images and
  videos draw their own background, so the tick isn't offered on them. Additive column
  `playlist_items.transparent_bg`.
- **RTSPS camera streams** (`rtsps://`, RTSP over TLS, e.g. UniFi Protect's default share link) on the
  Android and native Raspberry Pi / Windows / Mac players. The camera's certificate is checked (trusted
  authorities plus the host name) before the player sends it the login. A camera with a self-signed
  certificate can be marked **Camera uses a self-signed certificate**: still encrypted, but not
  verified, for that camera only. The native player makes the TLS connection itself, checks the
  certificate on it and relays that connection to Qt on loopback, because FFmpeg doesn't check
  certificates and can't be told to. New capability `playback.rtsps`, so a 3.0.1 player, which would open an rtsps URL as plain
  RTSP, is never sent one. Additive column `content.tls_self_signed`.

- **Fisheye (360°) cameras shown as a normal view, steered live ("digital PTZ").** A camera item can
  be marked as a fisheye: the screen cuts a flat, always-upright view out of the round picture and
  re-projects it on the GPU every frame, full screen or in a layout zone, on the Android and native
  players (`playback.fisheye`). Pan, tilt and zoom are set in the camera's Edit dialog, which can
  steer a chosen screen live while the sliders move; Save stores the view and moves every screen to
  it without a republish (read at send time, like `video_prerotated`). Optional touch steering on the
  screen (drag, pinch, double-tap to reset), off by default. New `camera_view` command (live only,
  never queued) and additive column `content.fisheye`. One shared definition (server/lib/fisheye.js)
  held to the Android and native maths by `shared/fisheye-vectors.json`.

### Fixed

- **Video wall tiles for web players start at the panel's real size.** The web player (browsers,
  Tizen, webOS, BrightSign, Vega) never reported the size it draws at, so the wall editor gave
  every such panel a 320x180 placeholder tile. It now reports it, and again after an
  orientation change or window resize. Walls already saved keep their tile sizes.
- **A group's Sync line names the protocol the way the Sync menu does.** With **Sync: Auto** it
  read "screentinker — mixed fleet", printing the internal id, and called three identical web
  players a mixed fleet. It now says "Standard — not every screen is a BrightSign" (or the reason
  that applies), in the dashboard's language. `GET/PUT /api/groups` add `sync_reason_code` and
  `sync_reason_count`; `sync_reason` stays English.
- **Clicking a screen on a new video wall selects the screen, not the player.** Create Video Wall
  (and **Fit player to screens**) lays the player exactly over the screens, so every click on a
  panel picked up the player. A press on the player now goes to the screen beneath it; drag the
  player by its PLAYER label or a corner handle (or use Fine position).
- **The video wall flow is translated.** Create Video Wall's prompts and toasts, the editor's
  toolbar, Fine position, the mounting choices, the Panels list and the How it works card were
  English in every language.
- **The wall's bezel fields say what unit they are.** H/V Bezel are canvas pixels (the gap
  Auto-arrange leaves between panels), as their label says, although the API fields are named
  `bezel_h_mm` / `bezel_v_mm`. The hint under them and the API docs now say so; nothing is stored
  differently.
- **The group bar no longer squeezes at 1440 px wide.** With the Auto: badge and the Sync controls
  showing, the group name broke over two lines and the badges stacked; the bar now wraps onto a
  second line instead.
- **The group Set Playlist toast counts only the screens that play it.** It said "Playlist assigned
  to 2 devices" when one of them kept its own playlist. It now says how many play it and how many
  keep another playlist (their own, a schedule's, a wall's or a higher-priority group's), and the
  confirmation no longer says it goes to all devices. `POST /api/groups/:id/assign-playlist`
  `devices_updated` is that count, with `devices_overridden` for the rest.
- **`scripts/upgrade.sh` no longer stops silently on a host without the `sqlite3` tool.** The
  server has SQLite built in, but the pre-upgrade backup uses the `sqlite3` shell; without it the
  script ended right after "Backing up db" with no message. It now checks first, offers to install
  the package (like it does Node), and otherwise says what to install, before changing anything.
- **Videos on the guide pages play again.** The /guides/ pages get the dashboard's security policy,
  which only allowed youtube.com frames, so the youtube-nocookie.com embed on the Samsung TV guide
  was a blank box. Every user guide (getting started, playlists, scheduling, layouts & zones,
  groups & walls, users & roles, white-label and troubleshooting) now embeds its video too.
- **With approval required, the playlist editor no longer offers a Publish button that can only
  fail.** The draft banner says to submit the playlist for review instead (the server already
  refused a direct publish, for every role).
- **The Reviews page is readable.** "Changes since the live version" and Preview name the files,
  widgets and playlists instead of printing JSON and ids, and adding one item no longer marks every
  other item as changed. The history window's "compare with live" gets the same fix.
- **Members (Advanced view) no longer says "Invite sent" when no email went out.** On a server
  without email it shows the invite link with a Copy button, as Simple view's Your team page does.
- **The sidebar shows your role in the current workspace** (Admin, Editor, Viewer) instead of the
  account-wide "user" that nearly everyone has. Platform staff still see their platform role.
- **Platform → Branding keeps an empty Brand name empty.** It was saved as "ScreenTinker", so the
  field read "ScreenTinker" after a reload. Screens behave as before: with Hide platform branding
  and no name they show no product name.
- **Simple view's role descriptions match what each role can do:** Editors can add screens too;
  what Admins add is inviting people and changing workspace settings.
- **A screen's Playlist tab names zones like the playlist editor.** Items without a zone said
  "No zone" there but "Main zone (Main)" in the editor, and an item's zone showed as the start of
  its id ("Zone: b8daf522"). Both now show the zone's name. `GET /api/devices/:id`
  `active_layout_zones[]` gains `is_main`, `width_percent` and `height_percent`.
- **The playlist editor shows item names on a 1280 px laptop.** The row's controls (Duration,
  From/To and the rest) took the whole width and the name disappeared; they now wrap onto a second
  line instead.
- **The schedule calendar uses a schedule's Color.** Blocks were always filled with the screen's or
  group's calendar colour and the chosen Color was only a thin left edge, so it looked as if it
  hadn't saved. A Color other than the default now fills the block (the edge keeps the screen's
  colour); a schedule left on the default looks as before. A long schedule name in a narrow block
  (two schedules side by side in Week view) now wraps instead of ending at "Past…".
- **"It's live!" no longer promises the screen changes in a few seconds.** Screens get the change
  that fast, but a screen keeps playing what's on and shows a new item when its turn comes in the
  loop (about 25 s in one test). The text now says so.
- **"Pairing code expired" now says what helps.** It told people to "restart the display to get a
  new code", which cannot work: a restarted player shows the same code. It now says the screen has
  not been online for over 15 minutes and to get it back online, then type the code again.
- **Create Account asks for 8 characters, like the server** (#691, reported by @samuelson-ben in
  #696). The form said "At least 6 characters"
  and let a 6- or 7-character password through, which the server then refused. In every language.
- **The setup guide's "No device found with that pairing code" goes away when you edit the code**,
  instead of staying under the box while the corrected code is typed.
- **Add screen shows one pairing error at a time.** After a too-short code, "Enter a valid 6-digit
  pairing code" was still on screen when the next attempt's error arrived, and the two stacked.
- **A screen's Default Content now shows on the web player** (Device Info → Settings → Default
  Content). The picture was put on the page but the "Waiting for content..." card stayed on top
  of it, so it was never seen. **Save Settings** also now sends the change to a screen that is
  already on, instead of it waiting for the screen to reconnect; that goes for orientation and
  background colour too.
- **A web player over the plan's screen limit says so.** After a reload it showed "Nothing
  scheduled right now" instead of "Device Limit Reached" (or "Trial Expired"): the suspension
  arrived while the cached playlist was already playing, and that item's timer later replaced the
  card. The suspension now stops what was playing first.
- **Uptime Timeline agrees with Recent incidents.** A screen that dropped and came back within the
  same 15 minutes was drawn all green at "100% uptime", right above an incident saying it was down
  for 4 minutes. Any downtime now marks its slot red, and the percentage is worked out by time.
- **A web player whose playlist has nothing it can play no longer spins.** A playlist made only of
  items of a type the player does not know showed "Waiting for content..." but skipped through
  them in a tight loop; it now retries every 15 seconds, like a single such item already did.
- **Device clock shows "--" until a screen reports its time zone**, instead of "UTC", which was
  only the setting's default.
- **Creating an account from an invite link lands in the invited workspace.** Someone who opened
  the link signed out and then signed up (or signed in) was added to the workspace, but the page
  reloaded mid-switch: they started in their own workspace instead, and a new account on a hosted
  server got its empty "Default" workspace and the setup guide. Accepting an invite now also marks
  the first-run guide done for that account, since they're joining a workspace someone else set up.
- **The playlist editor no longer looks as if Publish lost your work.** After **Publish** (or
  **Discard changes**) the editor redrew from a shorter answer than a page load gets, so until a
  reload the Layout row said "Each screen's own layout", the Default zone row and every Zone picker
  were gone, and items lost their schedule chip and clock icon. Screens and the saved playlist were
  always fine. Publish and discard now answer with exactly what `GET /api/playlists/:id` returns.
- **A white-labelled workspace is no longer told to install an app under its own brand.** The
  Settings Setup Guide said "Install the <Brand> APK" and the empty Screens page "Open the <Brand>
  player on a TV", but the installed apps (Android/Fire TV, Tizen, webOS, Roku, iOS, the native Pi
  and Windows players) are always called ScreenTinker; only the web player and what the server
  serves are white-labelled. Those texts, the device-owner note and the remote-shell greetings now
  say ScreenTinker in every language; the web player is still named after the brand. Saving the
  branding also updates the brand shown under Settings → About without a reload.
- **A whole-server export can no longer fill the disk** (Platform → Data & privacy). One did on our
  own server: it needed about twice the export's size, never checked free space, and when the disk
  filled it hung with its files left behind. Every 15 minutes a sweep also put the hung export back in
  the queue, so the next restart would have started it again. Now:
  - It's refused up front (HTTP 507, with the sizes) when it won't fit and still leave 5% of the
    disk, or at least 1 GB, free. Free space is checked again before each organization.
  - Each organization's zip is deleted as soon as it has been copied into the bundle, so the export
    needs about its own size plus the largest organization, not twice its size.
  - A write error (a full disk) ends the export as failed, and its files are removed. This applies to
    organization and personal exports too.
  - An export a restart interrupted is marked failed, never queued again, and its leftover files are
    removed when the server starts.
- **`/guides/` has a page** listing every guide by device, plus self-hosting and building content.
  It was a 404 (and `/guides` redirected into it), and every guide's "Guides" breadcrumb went to the
  home page instead. A guide, integration or solution address typed without `.html` now redirects to
  the page rather than answering 404. The hub is in the sitemap and `llms.txt`.
- **The web player uses the instance's branding** (#674, reported by @freefos). On a white-labelled instance, `/player`
  still said "ScreenTinker" on the tap-to-start screen, the status and setup screens, the info
  overlay and the tab title. It now shows the brand name instead: the one for the hostname before a
  screen is paired, then the brand of the workspace it's paired to (`device:paired` carries it, and
  the player remembers it across reboots). With **Hide platform branding** on and no brand name of
  its own, a screen shows no product name at all. This covers every screen that opens the `/player`
  address (a browser, a kiosk, a panel's URL launcher). The installed apps (Android, Fire TV, Tizen, webOS, Roku, the
  native players) are unchanged: their names and icons are part of the published build.
- **A camera in a layout zone reconnects by itself (Android).** A zone with one item had no error
  handling at all, and no zone had a stall watchdog. A camera whose connection dropped (the NVR
  restarted, the Wi-Fi roamed, the camera rebooted) froze on its last frame until the app was
  restarted. Zone and video-wall videos are now watched like full-screen video:
  - Watched: the frames actually drawn, so a picture that stops changing counts as a fault.
  - An error, or 10 s with no new frame (30 s buffering), is a fault.
  - On a fault, a zone of one item reconnects in place after 2, 4, 8, 15, then every 30 s. A
    rotating zone moves on as before.
  - A live stream in a wall zone reconnects instead of showing the zone background until a
    boundary it never reaches.

- **Empty zones stay empty on the web player** (#666, reported by @djalfe). In a multi-zone layout, a
  zone with nothing assigned to it showed a copy of whatever was playing, so the same content
  appeared in zones it was never put in. This affected browsers, BrightSign and webOS, which use
  the web player. Those zones now stay blank, as they already did on Android, Tizen, the native player and Roku. Items
  without a zone still go to the first zone that has nothing of its own, so no existing screen moves
  its content. If no zone has anything at all, the current item is still shown, so a layout never
  blanks the whole screen.

- **Android and Samsung Tizen now paint the device's background colour** (#325 parity). Only the web,
  native and Roku players did; on these two it was saved and never shown.
- **Web content is see-through unless you choose a background colour** (#660, reported by @djalfe).
  The web player gave full-screen widgets and HTML bundles a black frame that it never removed, so a
  transparent widget hid the screen's background colour behind black when it filled the screen (in a
  zone it didn't). The YouTube
  letterbox on the web, Android and native players was black too. A widget with no colour now shows
  the zone, layer or screen background behind it.
- **Widget backgrounds can be Transparent.** The colour pickers for the clock, RSS, text, cloud document
  and BI dashboard widgets had no way to say "no colour", so saving a clock or text widget turned its
  transparent default into black. Each now has a **Transparent** checkbox, ticked by default.

- **Applying a layout to a screen didn't reach the screen** until it next reconnected: the dashboard
  said "Layout applied" and the old layout stayed up. The screen is now told at once.
- **In a layout zone, an edited camera URL or certificate setting didn't reach the screen** (the zone
  only compared content ids). It now reconnects, as full screen already did.

- **UniFi Protect cameras did not play on Android.** Two media3 limits, both now handled in the
  player's own RTSP socket: (1) UniFi's share link ends in `?enableSrtp`, which makes the camera
  encrypt every RTP payload with SRTP, and media3 has no SRTP, so every track arrived as ciphertext
  (on the emulator this looked like an HEVC decoder fault). Over `rtsps://` the stream already
  rides the TLS connection, so the Android player now drops `enableSrtp` there. (2) media3's RTP Opus
  reader expects Ogg-style OpusHead/OpusTags packets that RTP Opus never sends, and one Opus track
  failed the whole stream; the player now puts those two headers in front of the first Opus packet,
  so Opus audio plays. Verified on a real Allwinner tablet (hardware HEVC + Opus) against a UniFi
  camera. The native player needed neither: FFmpeg handles SRTP and RTP Opus.
- **A camera or HDMI-in item couldn't be set back to "stay until skipped"** (play time 0) when
  editing it: the check only counted HLS as live. It now uses the same live types as adding.
- **A camera that was down or refused the connection reconnected about 60 times a second** when it was
  the only item that could play (Android and the native player). It now retries after 2, 4, 8 and
  15 s, then every 30 s.
- **Editing a live stream's URL didn't reach a screen that was showing it**: the stream never ends, so
  the new URL waited for a reboot. The screen now reconnects at once (Android and the native player).
- A stream added without a name was named from the end of its URL, which for `rtsp://user:pass@host`
  was the user name and password. It is now named from the path or the host, and never after a share
  token.
- **Simple view: "Replace what it shows now" added instead of replacing on a screen whose group has
  a playlist.** The screen made its own copy of the group's playlist and the new photo was added to
  the end, so it played the group's items too. Now only the chosen photos and videos play on that
  screen. The group's playlist and the other screens in the group don't change.

### Security

- **Camera passwords are no longer shown back.** A camera URL's password reaches only the screens that
  play it; every other JSON response (content library, playlist editor, device pages, API tokens, MCP,
  the Manager app, `/view` links) shows `rtsp://user:********@…`. An edit that keeps the stars keeps
  the saved password, but only for the same scheme, host and port, so an editor can't point the stream
  at their own host to collect it. A password is masked whole even when it holds a quote, a space or an
  `@`. Data exports keep the full URL, as backups.
- **Share tokens in a camera URL's path are masked too.** A UniFi Protect link
  (`rtsps://nvr:7441/<token>`) has no password; the token alone opens the stream. A path segment that
  looks like one (16+ letters and digits, mixed case) is shown as `********` and kept on edit, by the
  same rules as a password.
- The Android and native players no longer write a camera's password or share token to their logs.
- **The native Windows and macOS players use aiohttp 3.14.4** (#676), which fixes GHSA-2g87-pp6c-29x5
  and GHSA-5wr8-gcqf-gqf3 (high: unbounded memory/CPU use, no first-request timeout) and
  GHSA-494j-54xm-rwp3 (low). The server, Docker image, and Android, web, Tizen and Roku players are not
  affected; the Pi `.deb` uses Debian's own aiohttp.

### Contributors

- @lucianocosta: the complete Portuguese (Brazil) translation, 1 of the 32 commits in this release (#661).
- @neorai: the complete Spanish translation, 1 of the 32 commits in this release (#668).
- @freefos reported the web player ignoring white-label branding (#674); @djalfe reported empty and
  see-through zones (#666, #660) and asked for weather in their language (#667); @samuelson-ben
  reported the 6-vs-8 character password (#696).

### Sponsors

Thank you to @Semetra22 and @hapishyguy for sponsoring ScreenTinker on GitHub Sponsors, and to everyone
who sponsors privately.

## 3.0.1

Security fixes, the fixes from the first days of 3.0 in the field, account deletion, Telegram alerts,
reTerminal E-Series panels, and transitions inside layout zones on Android. Upgrading from 3.0.0 needs
no extra steps; from 2.6.x, follow `docs/upgrading-to-3.0.md`.

### Upgrade notes

- **`upgrade.sh` no longer lets apt's `needrestart` restart the server mid-upgrade** (#636). On prod
  the 3.0.0 upgrade's Node install triggered a restart whose dependency check ran `npm` alongside
  the upgrade's own `npm ci`, leaving files missing from `node_modules`. The script now runs apt with
  `NEEDRESTART_MODE=l` and `NEEDRESTART_SUSPEND=1`, and writes `server/.upgrade-in-progress`, which
  the server's dependency check waits for (up to 15 minutes; a stale marker is ignored).
- Additive schema only: `devices.reported_orientation`, `devices.reported_board`,
  `device_telemetry.humidity` and the `device_diagnostic_logs` table (reTerminal panels).
  No dependency changes.
- `PREVIEW_REFRESH=off` turns off the automatic preview screenshot after pairing or a playlist
  change (#645); `PREVIEW_REFRESH_*` tunes it.

### Added

- **Delete your own account** (#643): Settings → Account, the Manager app, and a public
  `/delete-account` page explaining how. It asks for your email, then your password (plus your
  2FA code), or a sign-in within the last 10 minutes for SSO and passkey accounts. It cancels a
  subscription first and refuses while you own an organization with other members or are the
  server's last platform admin. Google Play requires this for the ScreenTinker Manager app.
- **Telegram alerts** (#648): a sixth alert channel, next to email, Slack, Teams, PagerDuty and
  webhook, for screen offline, back online, screen problem and screen OK. The bot token is masked
  in the dashboard and kept out of every log and error. After a 429 from any channel, that channel
  pauses for the rest of the minute instead of retrying at once. Requested by @arminfauland (#646).
- **Seeed Studio reTerminal E-Series e-paper panels** (#644, from @renebohne's #638): profiles for
  the E1001–E1004 and the Sticky, Spectra 6 colour and 16-level gray rendering with dithering,
  rotation, temperature and humidity telemetry, diagnostic log uploads, and checksum-verified
  firmware updates served only from the server's own `server/firmware/` folder.
- **Android: shader transitions inside layout zones** (#650), as on the Pi, Windows and Mac player.
  A transition placed in a zone wipes that zone only while the others keep playing.
- **An HTML bundle can ask to be skipped** (#654) with
  `parent.postMessage({ type: 'screentinker:skip', reason }, '*')`. The player moves on and the
  item doesn't count as a play. It's ignored on a shared clock (walls, synced groups), when nothing
  else can play, or when the same item skipped last time. Requested by @arminfauland (#649).
- **Web player: Reload Player** on the device's Info tab, and an "Unpublished changes" notice with
  **Review and publish** on its Now Playing tab (#653).
- **A how-to guide: "Widgets, layouts and transitions"** at
  `/guides/digital-signage-widgets-layouts-transitions.html` (#651).

### Fixed

- **Android: an interactive web page that fails to load is retried instead of skipped** (#639).
  A panel up before its network, a DNS hiccup or a 5xx used to skip the item, so a one-item
  playlist stayed blank until the next round. The page now reloads with the same backoff as web
  items (2, 4, 8, 15, then every 30 s) while nobody is using it, and stays hidden until it loads
  cleanly. Other 4xx errors still skip. Thanks to @visimpres-glitch.
- **Web player behind a proxy that refuses WebSocket** now falls back to polling instead of
  retrying for ever (#653). The device page's add and remove messages now say screens update once
  you publish. Thanks to @davidsrrh for the report (#632).
- **Transitions:**
  - a transition applied to every zone's items, or landed on another zone's first item; each zone
    is now resolved on its own (#647);
  - an edited transition widget never reached the screens (#652);
  - the Transition form's hint now says it covers its own zone, and the bulk picker is a dialog
    instead of the browser's `prompt` (#652).
- **Dashboard sockets joined every workspace the user could open** (676 rooms for a platform admin
  on prod), receiving every screen's live events. They now join the current workspace only; a
  device page opened in another workspace asks for that screen alone (#637).
- **Screen previews stayed on the pairing-code frame after pairing.** The server now asks for one
  screenshot shortly after pairing or a real playlist change, with per-screen and per-node limits
  (#642, #645). The "Find feeds" preview no longer shows broken images for http feeds (#642).
- **Content freshness** missed dates in dashed and dotted file names such as
  `christmas-2025-menu.png` (#641).
- **"Set up my screens with A.I."** failed with some local models' replies (qwen2.5 14B went from
  1 in 3 to 3 in 3 usable) (#641).
- **Generate captions** refused a local Whisper server that the platform admin had allowed for
  private A.I. on a hosted instance; captions now also follow "only private A.I." (#641).
- Pairing an imported screen, and declining a content request, used the browser's `prompt`; both
  are in-app dialogs now. Declining sends the request's version, so two reviewers can't both decide
  it. The Simple view's Add a screen guide now shows the upgrade prompt at a plan limit (#640).
- The Slides page could throw when left while it was still loading (#655).
- The import tests could leave a `screentinker-import-*` folder in tmp, and fail intermittently.
  The partial file of a refused zip entry was removed before its asynchronous open had finished,
  so it could be created afterwards. It is now removed once the stream has closed, before the
  import rejects. The import's temporary files are also removed before its reply is sent, rather
  than just after.
- **Raspberry Pi, Windows, macOS, Samsung Tizen and Roku players: layout zones are see-through**
  (#657). Each zone painted its saved background colour, which is black unless changed, so a
  full-screen zone holding a transparent PNG (a seasonal frame, say) covered every zone beneath it in
  black, and a logo's transparent corners showed black. Layout zones now paint no fill, as on the web
  player and Android. Video-wall zones keep their colour. On Roku, a web page or widget in a zone is
  still drawn over that zone's colour. Thanks to @KiwasoVR for the report.

### Security

- A content request could reach screens before approval. In a workspace without "require
  approval", a published smart playlist whose rules matched the upload (its type, the form's
  folder, or the requester-chosen title) republished with the pending file in it. A request's
  file is now inactive until it is approved, and smart playlists also skip any file with a
  pending request.
- Content-request emails built their links from the request's Host header when `APP_URL` was
  unset. The reviewer notice and the requester's status link now use the same public origin as
  every other emailed link.
- Guests joining a screen share by code received the organization's long-lived TURN username
  and password. Guests now get STUN only. Where the server's TURN uses a shared secret
  (`GO2RTC_TURN_SECRET`), they still get its short-lived credentials.
- Passkey sign-in issued a session to an account its organization had deactivated (SCIM).
  It now returns 403 `account_disabled`, as password sign-in does. So do the steps that finish a
  sign-in later: the TOTP or passkey second factor, and the Manager app and SSO hand-offs, for an
  account deactivated after the password or the identity provider's answer.
- Crafted text could tie up the server for seconds to minutes (regular expressions that slow down
  sharply on long inputs). This affected:
  - news feeds and feed discovery: any feed a widget points at, up to 4 MB, plus pages, sitemaps
    and robots.txt
  - RSS and Atom data sources, up to 2 MB
  - uploaded or transcribed captions
  - A.I. starter and translation text
  - stock-media results
  - a few trailing-slash trims on admin settings

  All now run in linear time, and their output is unchanged.
- Three file paths built from a device ID, a disk-import name or an upload path are now checked
  against their own folder at the point of use. None was reachable with untrusted input.

### Also new in 3.0.0 (missing from its notes)

- **News feeds are read by the server** instead of every screen asking rss2json.com. RSS, Atom and
  JSON Feed, feed discovery from a pasted site, and headlines from a site that has no feed (honouring
  robots.txt). Screens contact only your server, and there's a new "headlines with pictures" look.
- **Samsung Tizen: portrait video** plays from TV-safe copies of tall videos, with a fit fix.
- **YouTube "Play to end"** (#624; #628, #629) plays a video to its end instead of looping it until the
  item's duration, which is now only a fallback. It's on for YouTube items you add, in full screen and
  in zones, on Android, the web player, Tizen and the Pi/Windows player. Walls, synced groups and
  one-item playlists keep their shared clock.

### Contributors

- @renebohne: Seeed Studio reTerminal E-Series support, 19 commits (#638, merged in #644).
- @visimpres-glitch: interactive pages retry instead of skipping (#639).
- @arminfauland requested Telegram alerts (#646) and bundle skips (#649); @KiwasoVR reported the
  black layout zones (#657); @davidsrrh reported web players missing changes (#632).

### Sponsors

Thank you to @Semetra22 and @hapishyguy for sponsoring ScreenTinker on GitHub Sponsors, and to everyone
who sponsors privately.

## 3.0.0

The ease-of-use release: a guided first run, a simple menu for new accounts, trial-to-paid that
explains instead of refusing, Node 22 enforced at boot, and the 3.0 security review. Every 2.x
capability is still here, and existing accounts see no change to their menu. Full design and
security notes: `docs/v3-review.md`. Upgrade steps: `docs/upgrading-to-3.0.md`.

### Upgrade notes

- **Node.js 22.14+ is enforced.** Below it the server prints what it needs and exits 78
  (`server/lib/node-guard.js`). Shipped units carry `RestartPreventExitStatus=78`.
  `ST_ALLOW_OLD_NODE=1` downgrades the refusal to a warning.
- **The first boot of every new version snapshots the database** before migrating
  (`remote_display.pre-upgrade-*.db`, newest 3 kept; `server/lib/upgrade-snapshot.js`).
- Additive schema: `users.token_version`, `users.ui_mode`, `users.onboarded_at`, and the
  `conversion_events` table. A one-time step marks pre-3.0 accounts as onboarded, on the full menu.
- **Password and 2FA changes now end your other sessions** (`token_version`). Sessions issued by 2.x
  stay valid until the first change.
- **Self-hosted:** later signups get enterprise instead of a 14-day trial
  (`SELF_HOSTED_SIGNUP_PLAN=trial` restores 2.x).
- Emailed links use `APP_URL`, or the `PUBLIC_HOSTS` allowlist. A placeholder `JWT_SECRET` is refused
  in production.
- `scripts/remotedisplay.service` is now a template filled in by `install-service.sh`.
- `upgrade.sh` checks the Node the service actually runs.

- **A new server dependency**, `@simplewebauthn/server` (pinned, for passkeys): run `npm ci` in
  `server/` when upgrading from a checkout. Docker images and release bundles already include it.
- **Passkeys need a stable public address**: set `APP_URL` (or list the host in `PUBLIC_HOSTS`) on
  HTTPS. Without it passkeys stay off and Settings tells platform admins what to set.
- **New optional environment variables:** `PEXELS_API_KEY` / `PIXABAY_API_KEY` (free stock media;
  or paste a key in Platform → System), `SCREEN_SHARE_ENABLED` / `SCREEN_SHARE_MAX_MINUTES`,
  `SCIM_RATE_LIMIT`, `FRESHNESS_DIGEST=off`.

### Added

- **First-run guide reached by default** for new accounts. It offers an in-browser player path, a
  sample image, and server-side completion (`users.onboarded_at`).
- **Simple menu** (`users.ui_mode`): about 10 items for new accounts. A **Simple | Advanced** switch at the top of the menu changes it
  per account. Every page still opens from a link or bookmark.
- **Simple view is guide-style** (`views/simple-home.js`). There is no sidebar. Home asks "What
  would you like to do?" with four tasks: Add a screen, Change what a screen shows (replace or add;
  upload, pick from the photos and videos already in the library, sample, or same as another screen), Upload photos (then choose the screens), and Get help.
  Your screens are listed below with their status. A top bar carries the Simple | Advanced switch and
  an account menu. Other pages still open with the full shell from links and bookmarks.
- Simple view, for the person who runs the server (platform admins): an **Admin** entry in the
  account menu (Platform → Overview, with the way home), an **update available** notice on the
  home page, and the one-time "share install statistics?" question that was only on the Advanced
  dashboard.
- **ScreenTinker Manager**, a new Android app (`android-admin/`, `com.screentinker.manager`) for
  updating screens from a phone. It wraps the Simple view and adds:
  - several servers, with switching between them;
  - Android's photo picker;
  - "Share → Show on a screen" from Photos;
  - invite links through the share sheet;
  - Advanced, Admin and Settings in the browser.

  Single sign-on (Google, Microsoft, OIDC, SAML, organization SSO) runs in the phone's browser and
  hands the session back through a PKCE-style, single-use code (`POST /api/auth/sso/app-exchange`).
  See `docs/manager-app.md`.
- **Your team** (Simple view, workspace admins): invite someone as "can update screens", "can only
  look" or "can manage everything", see who is in the workspace, cancel invites, remove people.
  When the server cannot send email, the invite link is offered to share or copy. The invite
  response now carries `email_sent` and `accept_url`.
- **Add screen in Simple view is the same step-by-step guide** (`#/add-screen`): open the player,
  connect it, choose what it shows. The last step also offers "show the same as another screen".
  Advanced view keeps the Add screen dialog.
- The guide's upload step takes **several photos and videos at once** (pick or drag and drop). They
  all go on the screen and are published once.
- Simple view also hides power-user controls inside pages: on a screen's page, Remote, Controls,
  Terminal, talk, device-owner, move, block, layout and "Copy to".
- In the simple menu, adding content to a screen publishes it. The release gate still applies, so
  workspaces that review keep the draft.
- **Trial banner** (hosted, org owner, dismissible per day); a first-screen moment; a trial-ended
  banner that says what was kept.
- **Upgrade prompt** on `DEVICE_LIMIT` / `STORAGE_LIMIT` / `FEATURE_LOCKED`, naming the server's
  `suggested_plan`.
- A "Pro" pill on Media URL. Screens paused by the plan are badged on the Screens page
  (`plan_paused` in `GET /api/devices`).
- **Subscription page:** recommended plan from usage, or from the prompt that sent you; a "when the
  trial ends you keep / paused" list using the real Free-plan limits; cancelled-checkout handling.
- **Trial-to-paid funnel** (hosted only): `lib/conversion-events.js`,
  `POST /api/subscription/events`, `GET /api/subscription/funnel`, and Platform → Overview →
  "Trial to paid".
- `/api/auth/me` now returns `trial`, `plan_name`, `plan_limits`, `plan_features`, `self_hosted`,
  `subscription_status`, `ui_mode`, `onboarded_at`.
- `POST /api/auth/sessions/revoke-others` and Settings → "Sign out everywhere else".
- CI runs the unit suite on Node 22.14.0 as well as on the latest 22. `.nvmrc` added.

- **Self-hosted: an occasional GitHub Sponsors ask** in place of the trial banner. It is shown to
  platform admins only, after setup: at once on an install upgraded from an earlier version, after
  3 days on a fresh one. "Not now" snoozes it for 30 days; "Don't ask again" ends it. A permanent
  link sits in Settings → About. `ST_HIDE_SPONSOR=true` turns it off.

- **Make a sign.** New users can put a professional sign on a screen in about a minute, with no
  photos: pick one of 14 built-in designs (today's specials, sale, opening hours, welcome, event,
  announcement, now hiring, holiday closure, Wi-Fi with a join QR code, safety notice, celebration,
  live countdown, room/reception, QR link), type your words with a live preview, and choose screens.
  Designs work offline on every install, in landscape and portrait, and each sign is an ordinary
  slide deck, editable later in Slides. A per-workspace **brand kit** (business name, logo, colours,
  headline font) pre-fills and themes every design, with text colour chosen for contrast. From the
  Simple home, Slides → New from template and the first-run guide. See docs/make-a-sign.md.
- **Free stock photos and videos.** Search Pexels and Pixabay inside ScreenTinker and add what you
  pick to your library: "Free photos" in Simple view's Change and Upload flows and the setup guide,
  and "Free stock photos and videos" in Content → Add content. Items arrive at signage size (about
  1920px photos, HD video), count toward storage like uploads, and keep the photographer credit and
  licence. Keys stay on the server; searches are cached and rate limited. See docs/stock-media.md.
- **Menus from Square and Shopify.** Menu boards and price displays take their items straight from
  a Square item library or a Shopify store: sections, sizes, prices in the store's currency,
  descriptions, photos and sold-out items. A price change or sold-out mark at the till reaches the
  screens on the next sync (5 minutes by default, or Sync now). Shopify connections are read-only
  (`read_products`); credentials are encrypted and only ever sent back to the store they were saved
  for. Advanced → Data sources, or "Menu from Square/Shopify" in the menu board editor. See
  docs/pos-menus.md.
- **Share your screen to a screen.** Present a laptop on any screen running the web player, straight
  from the browser, and the screen goes back to its content the moment you stop. Editors use **Share
  my screen** on a screen's page or in Simple view; admins can turn on a rotating **meeting-room
  code** per screen so guests can share at `/share` without an account. Peer-to-peer WebRTC (no
  sidecar, nothing recorded) using the organization's STUN/TURN settings. The sharer needs HTTPS; the
  native Android and other non-browser players do not support it yet. See docs/screen-share.md.
- **Passkeys.** Sign in with a fingerprint, face, device PIN, phone or security key: add one in
  Settings → Passkeys (or the Simple view account menu), then "Sign in with a passkey" or pick it
  from the browser's autofill. Accounts with two-factor codes can use a passkey in place of the
  code; removing a passkey signs out your other devices; SSO-only organizations refuse passkeys like
  passwords. Not yet available inside the Manager app. See docs/passkeys.md.
- **User provisioning (SCIM 2.0).** Connect Okta, Microsoft Entra ID or any SCIM 2.0 provider under
  Settings → User provisioning: people are created, updated, deactivated and removed automatically,
  and groups grant workspace roles mapped by org admins. Provisioned people sign in with the
  organization's SSO; deactivation ends their sessions at once. Same safety rules as org SSO
  (verified domains only, never platform accounts, org roles or the owner). See docs/scim.md.
- **Screen verification.** ScreenTinker checks what each screen is actually showing, not just that
  the player is online: from the screenshots players send plus an occasional verification capture
  (every 30 minutes by default), each screen is Verified, Blank, Frozen, Unexpected content, Panel
  off or Unknown. A problem must persist before it counts and clears itself on recovery; confirmed
  problems go to Slack, Teams, PagerDuty, webhook or email channels ("screen problem" / "screen
  recovered"). Badges on Screens and the screen page, plain words in Simple view ("Showing a blank
  screen"). No extra images are stored. See docs/screen-verification.md.
- **What will this screen show?** Pick any screen and any date and time to see exactly what it will
  play then, and why: which schedule, group, wall or head-office rule won, and why each item does or
  doesn't play (expired, outside its hours, condition not met, not playable on this player, screen
  powered off). A clickable day/week timeline, a whole-group comparison, and "What's coming up" on
  Simple view's screen cards. The forecast uses the same rules as the live screen (proven equivalent
  by tests). Read-only API: `GET /api/devices/:id/simulate`, `/simulate/payload`, `/timeline`,
  `GET /api/groups/:id/simulate`. See docs/preview-at-time.md.
- **Content freshness.** A **Freshness** page (Insights) shows how old the content your screens
  actually played is and lists what needs a look, worst first: items mentioning a date that has
  passed ("Christmas 2025", "Sale ends Oct 3"), holiday content out of season, expired items still in
  playlists, and things unchanged for 30 or 90 days, each with a plain reason and one-click fixes
  (replace, take off screens, set an expiry, snooze). **Stale** chips on cards, a gentle nudge on the
  Simple home, and an optional weekly digest email with one-click unsubscribe. See
  docs/content-freshness.md.
- **Content requests.** Share a request form so staff, students or departments without an account
  can send something for the screens: each form sets where requests may go (friendly names over
  screens, groups or playlists), file rules (type, size, resolution, shape, video length, checked on
  the server), notice, a daily limit, and who may use it (anyone with the link, an email in your
  domains confirmed by code, or your SSO). Requesters get a reference number and a status link;
  requests land in Reviews and go live only after an explicit approval, for exactly the requested
  dates. See docs/content-requests.md.
- **Web player: `?autoplay_audio=1`** starts with sound on kiosk browsers that allow it (e.g. Fully
  Kiosk with Autoplay Audio), skipping the tap screen; anywhere else it behaves as before (#627).
  See docs/web-player.md.

- **Accessibility checker.** ScreenTinker checks what goes on your screens: text contrast against the
  real background (WCAG 2.2 AA, including text over photos), text too small for the viewing distance
  (ISO 9241-303), videos and GIFs that flash more than three times a second (WCAG 2.3.1), and videos with
  sound but no captions. An Accessibility page lists problems worst first with one-click fixes; publishing
  warns first ("Publish anyway"), and admins can optionally block publishing with errors. Every built-in
  sign design meets AA contrast with any brand colours. **Generate captions** transcribes a video's audio
  with the speech-to-text service you choose (OpenAI or a local Whisper server) into an editable subtitle
  track; nothing is sent until an admin sets one up. See docs/accessibility.md.
- **Experiments.** A/B test what's on your screens: show two to four versions of a sign, menu panel or
  video in place of one playlist item, by location or by time of day, judged on sales imported read-only
  from Square or Shopify, QR scans, audience looks or your own CSV, with a plain-language verdict and a 95%
  interval, then roll out the winner in one click. Players need no update; only hourly totals are
  imported. See docs/experiments.md.
- **Energy & carbon.** Insights → Energy estimates electricity use and CO2e per screen, group and
  workspace, what power schedules saved, and where more could be saved, with CSV and an ESG appendix.
  Wattage from your figures, 52 cited datasheet/EU-label panels, or an EU-label estimate by size; carbon
  from Ember's country averages or your own figure. Clearly labelled estimates. See docs/energy.md.
- **Private AI.** Run AI on your own hardware (Ollama, LM Studio, llama.cpp, vLLM, LocalAI or any
  OpenAI-compatible server) with a "data stays on your network" badge and an optional "Only allow private
  AI" policy per organization. New on top: **Set up my screens with AI** (describe your place, get 3–6
  signs in your brand) and **Translate** (signs and decks into other languages, reviewed by a person; each
  screen shows one language or rotates). See docs/private-ai.md.
- **Site cache.** A small always-on box at a site (Raspberry Pi, NUC or Docker) downloads media once and
  serves it to every screen on that network; screens check each file's sha256 and fall back to the
  server, so a cache can save bandwidth but never blank a screen. Web and Android players. See
  docs/site-cache.md.
- **Switch to ScreenTinker.** New accounts are asked in the first-run guide whether they're coming from
  another app; imports media, playlists, layouts, schedules and screens from Xibo, Yodeck, ScreenCloud,
  Screenly and Anthias through their official APIs, or a zip of media with optional CSVs from anything
  else. Background, resumable, never duplicates; old screens arrive as placeholders ready to pair; API
  keys are deleted when the import ends. See docs/migrate.md.
- **Your data, provably.** Data & privacy pages (platform and organization) built from the running
  configuration: where data lives, what is encrypted, every integration and what it sends where,
  retention, sign-in security, and whether everything stays on this server; an outbound connections log
  of every external host contacted and why; a complete organization export (and a personal export);
  organization deletion after a 14-day grace period; an optional public printable `/trust` page.
  See docs/trust.md.
- **Slides: edit like PowerPoint.** Resize handles, multi-select and marquee, smart guides and snapping,
  arrow-key nudge, bring to front / send to back, align and distribute, cut/copy/paste/duplicate,
  double-click to type on the slide, and undo/redo for every change. See docs/slides-editor.md.
- **Platform overview: this server.** Disk, CPU and memory of the machine running ScreenTinker, with a
  warning under "Needs your attention" when the disk or memory runs low.

- **Move your organization to another server.** Import an organization export into another ScreenTinker
  server from Settings → Data & privacy: pull it straight from the old server (resumable, checked against
  its digest), upload the zip, or (platform admins) pick it from the server's `imports` folder. Works when
  the old server is gone (recovery), restores into a new or empty organization with every id remapped,
  never overwrites, and rolls back on failure. Members become invites, integrations arrive switched off
  with a reconnect checklist, and a handover file lets the old server send its screens across. Platform
  admins can export and restore the whole server. See docs/move-server.md.
- **Screen share on more players, and on several at once.** The Android app, the Raspberry Pi / Windows /
  macOS app, the iPad app and Samsung Tizen 10+ can now show a share; the remote viewer shows the share
  while it is up. Multi share shows one capture on several screens or a group (up to
  `SCREEN_SHARE_MAX_TARGETS`, default 6). Screens that cannot show a share say so by name.
- **Display links everywhere, and mirrors.** Any display can get a web player link from its page. Opening
  a display's link in a second place while it is on creates a *mirror*: it plays the same content and has
  its own status, remote view and proof-of-play (mirrors count as screens on your plan). Different display
  links in one browser keep separate identities and caches.
- **Layouts on playlists, portrait versions, and campaigns.** A playlist can carry its own layout, so a
  group of screens shows the same zones without per-screen setup (head office > schedule > playlist >
  screen). Layouts can have portrait and 4:3 versions, picked per screen automatically. Campaigns put whole
  layouts in a playlist (layout A → a full-screen video → layout B); the web player and Android app switch
  smoothly, other players play a simplified version and the editor names them. See
  docs/layouts-and-campaigns.md.

### Changed

- "Screen" is the user-facing noun (Screens, Add screen, Connect screen).
- The Add screen dialog puts the code first and folds the downloads and advanced options.
- The Screens toolbar wraps on phones.
- Content library reads no longer count against the 30/min per-IP content-operations budget; the
  global backstop still bounds them.

### Fixed

- The onboarding wizard was unreachable from signup.
- The past-due banner disappeared after the first `/me` refresh (`subscription_status` was never
  returned).
- Trial copy said "Free plan (1 device)" and "Pro (15 devices)" against seeded limits of 2 and 25.

- **Web player: adding items to a one-item playlist now reaches the screen.** A lone video or
  YouTube item looped forever and the new items never played until the browser restarted; the clip
  now finishes its pass and the playlist moves on (#632).
- **Web player: a display link (`/player?k=…`) wins over an identity left in the browser.** A casting
  device or kiosk that had been paired before (or whose server was rebuilt) showed a pairing code as a
  new display; it now becomes the link's display, and an unrecognised link says so on screen (#630).
- **Self-hosted servers serve the native Raspberry Pi player** (#634). `/download/pi` answered 404 on
  every self-hosted install, so `raspberry-pi-setup.sh --native` could not install it: the `.deb` is
  not in git and nothing built it. The Docker image, `scripts/upgrade.sh`, `scripts/debian-13-setup.sh`
  and the release tarball now build or carry it, and the release has it attached. When a server still
  has none, the setup script says so and points at the browser player, instead of asking whether the
  server is 2.3 or later.
- **`scripts/upgrade.sh` installs the release's player packages** (#634). Before, only a tarball
  install had the signed Android APK, the webOS and Tizen packages and the Windows/macOS installers,
  and every git install copied them in by hand. The upgrade now downloads the ones the release has
  attached, checks each against the SHA-256 the release publishes, and puts them where the server
  serves them (the checkout root and `native/dist/`). A file it replaces is kept as `.bak-pre-<tag>`.
  The APK's `.version` only moves with the APK. A copy kept in `DATA_DIR` still wins, so a pinned APK
  stays pinned. `UPGRADE_SKIP_PLAYERS=1` turns it off. A failed download warns and never fails the upgrade.
- **ScreenTinker Manager: password sign-in threw in the app** (a 3.0 pre-release regression).
- **Simple view:** workspace switching, read-only handling for view-only members, and the
  "No TV handy?" card on phones.

- **Slides: dragging an element on a slide with a background photo moved a different element** (or the
  photo) until you let go; it now moves the one you selected.
- **Settings: the two-factor, passkey and sign-in cards no longer throw** when you leave the page while
  they load.

- **Screen share: the remote viewer showed the paused playlist (or the status card) during a share**; it
  now shows the share.
- **Display links: the same link open in two browsers took turns** (one showed "Waiting for content" and
  the remote view flipped); the second opening is now a mirror.

### Security

21 fixes from the 3.0 review. None were critical. The highest:

- server-side Chromium could render internal URLs from layout zones and widgets;
- revoked access persisted on open dashboard sockets and PTY sessions;
- data-source secrets could be redirected to an attacker host;
- JWTs were not revoked on password change;
- reset links were built from the Host header;
- viewers could pair screens;
- a zip bomb in HTML bundles;
- unauthenticated import uploads were left on disk;
- digest-name content poisoning on import.

The full table and the deliberately deferred items are in `docs/v3-review.md` §4.

### Contributors

- @gainskills: playback resumes when the app returns to the foreground (#625).
- @arminfauland: every video gets a poster, so Android WebView no longer skips large clips (#626).

Each authored 1 of the 158 commits in this release.

### Sponsors

Thank you to @Semetra22 and @hapishyguy for sponsoring ScreenTinker on GitHub Sponsors, and to everyone
who sponsors privately.

## 2.6.2

A server-only fix release on the 2.6 line. It still runs on Node 20, so it can be installed before a
host moves to Node 22. No player changed.

### Added

- **Self-hosted instances can open private addresses for outbound requests** (#618, reported by
  @davidsrrh). A calendar or data source on the LAN was refused with "The address is not allowed",
  with no way to allow it. The same guard covers webhooks, OIDC, Canva, embedded renders, the media
  proxy, plugin egress and hosted AI. Two settings, both off unless set:
  - **`OUTBOUND_ALLOW_HOSTS`** takes names (exact or `*.suffix`), IPs and CIDRs.
  - **`OUTBOUND_ALLOW_PRIVATE=true`** opens every private-network range at once, for single-tenant
    installs.

  Cloud metadata addresses stay blocked whatever is set. On a self-hosted instance the "not allowed"
  message now names the settings. See `docs/outbound-requests.md`.

### Fixed

- **Talk media routes need write access** (#597). Publishing into, and listening to, a device's Talk
  session, and publishing a workspace-wide broadcast, now need the same write access as starting a
  session (`dashboard:talk-start`). Before, read access was enough. Reading the session info stays open
  to members.
- **Hosted AI requests are checked at connect time** (#597). On hosted instances every AI request
  (chat, models, image generation, ComfyUI) goes through one transport. It vets the address it
  actually connects to, so a hostname that resolves to a private, loopback or link-local address is
  refused even after DNS. It does not follow redirects. This now includes the image URL an
  OpenAI-compatible endpoint returns, and the save-time endpoint check now also refuses bracketed and
  IPv4-mapped IPv6 literals. OIDC discovery, JWKS and token requests use the same connect-time check.
  Self-hosted instances are unchanged, so local and LAN AI servers keep working.
- **Proof-of-play reports stay in step with the raw plays** (#612). The hourly rollup computed each
  hour once, when the hour ended, but plays are closed later, offline backlogs arrive with past times,
  and device deletes remove their rows. On a copy of a production database the rollup had drifted in
  31 workspaces: seconds were up to 40% short, and deleted devices were still counted. Later changes
  to an already-rolled hour now mark it for recomputation from raw, and the retention prune deletes
  whole hours and is never mistaken for such a change.
  - **One-time repair on first boot:** it recomputes every hour that still has raw rows, in short
    passes on the maintenance sweep. On a production-sized copy that was 2,142 hours in about 22
    minutes, with the slowest pass at 59 ms.
  - Once it has finished, `scripts/verify-play-rollup.js` should report OK. It is then safe to lower
    `PLAY_LOG_RETENTION_DAYS`.

## 2.6.1

A fix release for 2.6.0, found while filming its release video. Server only: no player changed.

### Fixed

- **E-paper and other embedded panels lost all their telemetry** unless they sent `X-ST-Charging`
  (#583). `device_telemetry.battery_charging` is `NOT NULL DEFAULT 0`. The embedded routes inserted
  an explicit NULL when the header was missing, so the insert failed, and a bare `catch {}` hid it. A
  panel sending only the documented battery, Wi-Fi signal and firmware headers (#570) never got its
  battery or Wi-Fi cards. Unreported charging is now stored as 0, and a failed write is logged once
  per device instead of swallowed. The old test passed against a hand-written table whose column
  was nullable. That table now matches `schema.sql`, and a new test runs against the real database.
- **E-paper panels can set a power schedule from their display page** (#583). The embedded renderer
  honours a device power schedule (#569), but the editor lived only in the Controls tab, which
  needed a volume or brightness control. Embedded panels now get the tab with only the schedule in
  it.
- **The Triggers listener settings are no longer offered on Roku** (#583), which does not implement
  triggers. Launch Player stays, because on Roku it refreshes the app.

### Release tooling

- `scripts/finalize-release.sh` builds the Roku sideload zip from the tagged tree and uploads it as
  `screentinker-roku.zip` (#582). The release is not complete without it. Until Roku publishes the
  store app, it is installed in developer mode from that zip.

## 2.6.0

**@renebohne authored 3 of the 13 commits in this release (#569, #570, #571):** display power schedules
and deep sleep for e-paper and other battery panels, device telemetry over HTTP polling, and
dithering profiles with remote reboot. Thank you, René.

### Upgrade notes

- **The first start after upgrading builds two indexes on `play_logs`** (#577). It is one synchronous
  statement per index, so the server answers nothing until both finish, and the log says so before it
  starts. On screentinker.com (5.2M plays) both took 10 s with a warm cache. A cold copy of the same
  database took 48 s and 56 s at idle disk priority. Do not stop the server while it builds. Every
  start after that skips them.
- **Roku screens need Chromium on the server** for widgets, web pages and slides, which reach a Roku as
  pictures the server draws (`GET /api/player/raster`). Without `CHROME_PATH`, those items answer 501
  and the Roku skips them; images and video play either way.
- `scripts/upgrade.sh` is a tracked file, so the copy that runs is the one from the release you are
  leaving. Its pm2 support (below) helps from the upgrade after this one, or now if you run the new
  script from outside the checkout with `APP_DIR=`.

### Added

- **A ScreenTinker player for Roku** (#576, #579). A native BrightScript app on the same socket protocol
  as every other player. It pairs with a code, and plays playlists, schedules, play order, power
  schedules and multi-zone layouts. Clocks are drawn on the Roku, and everything that needs a browser
  is a frame the server renders. It needs Roku OS 15.1 or later. It is submitted to the Roku Channel
  Store, and will be added with the channel code `Screentinker` once Roku publishes it.
  - Server side: a `roku` player family, `GET /api/player/raster` (server-rendered frames, with an
    ETag), and time-zone offset tables in the playlist payload, because a Roku has no time-zone
    database.
  - Certification: the app no longer holds off the system screensaver, honours the Roku's Autoplay
    setting (it waits for OK when Autoplay is off), sends Roku's launch and dialog beacons, accepts
    Roku deep links, and leaves on Back from the first-run prompt. It declares RSG 1.3, logs its memory
    limits and warnings, and uses `StandardKeyboardDialog` for the server address.
  - Found on the first real Roku and fixed: a render-thread crash (black screen) from `roUrlTransfer`
    (now `roku/tests/check-threads.js`, in CI); full Roku error details for videos that will not
    decode; and a playlist with nothing playable no longer spins. It shows a message on screen and
    retries after 30 s, doubling to 5 minutes, and failed attempts are not recorded as plays.
  - What a Roku cannot do is written down, not glossed over: it does not start by itself after a power
    cut, cannot be rebooted, screenshotted or have its volume set remotely, and cannot decode H.264
    taller than 1080 pixels (portrait clips). See the new guide (#580).
- **E-paper and battery panels follow display power schedules** (#569, @renebohne). The embedded
  renderer evaluates the device's power schedule, then its group's. During an off window it answers
  with how long the panel may deep sleep, so a panel can sleep through the night on one charge.
  A missing or broken schedule falls back to on.
- **Embedded panels report battery, Wi-Fi signal and firmware** (#570, @renebohne) through
  `X-ST-Device-Battery`, `X-ST-Device-RSSI` and `X-ST-Firmware-Version` on their HTTP polls. Each poll
  counts as a heartbeat. The display's page shows the battery and Wi-Fi cards, and the device name is
  sent back in `X-ST-Device-Name`.
- **E-paper dithering profiles, and remote and scheduled reboot for embedded panels** (#571,
  @renebohne). Pick Floyd–Steinberg, Atkinson or none (threshold) per display. A reboot, from the
  dashboard or the nightly reboot schedule, is queued and delivered on the next poll as
  `X-ST-Command: reboot`. Controls a polling panel cannot honour are hidden.
- **Templates: ISO event times, larger `ST.data`, and translations** (#574). iCal data adds
  `event_N_start_iso` / `_end_iso` / `_all_day`, and `max_events` goes up to 200. `ST.data` holds up to
  3000 keys per source, with byte caps that keep a template under the render limit. A template package
  may carry `locales/<lang>.json` for ten languages, validated strictly at install, and slide
  countdowns take a `locale`.
- **Templates library: search, filters and bulk install** (#575). Search covers names, descriptions,
  tags, id and author, in English and the translated text. You can filter by status, type,
  orientation and tag. **Install selected** and **Update all** take one confirmation, which still names
  every code template and the hosts it may contact. The Templates page is translated into de, es, fr,
  hi, it, ja, nl, pt and zh.
- **Boot warnings for two silent self-hosting traps** (#578).
  - `[config]` names any key in `server/.env` or a repository-root `.env` that the running server does
    not have, and says why: the file is not read, it is read only by `npm start`, or the environment
    overrides it. Key names only, never values.
  - `[secrets]` reports a `JWT_SECRET` that changed under saved secrets: everyone is signed out and
    saved secrets cannot be decrypted. When the server's generated `certs/.jwt_secret` is the previous
    secret, the warning names it as the way back.
- **`scripts/upgrade.sh` restarts pm2 and anything else** (#578). It uses `RESTART_CMD`, then the
  systemd unit, then the pm2 process for this checkout. If none applies, it says the new release is
  installed but not running, and exits 2. A failing step is named, with the advice not to finish by
  `git pull`. Local edits to tracked files stop it before the backup.
- **A Roku guide, Roku in the platform lists, and the Roku Streaming Stick 4K under Known issues on the
  certified hardware page** (#580). That tier is not Certified Hardware and carries no support
  commitment.

### Fixed

- **Deleting content or a widget froze the whole server** (#577). `play_logs.content_id` and
  `widget_id` are `ON DELETE SET NULL` foreign keys with no index since #451, so each delete scanned
  every play synchronously. On screentinker.com that meant up to 34 s per delete, dropping screens
  and dashboards. Account deletion paid one scan per item. Two partial indexes make each delete a
  lookup (180 ms to 10 ms on 3M rows).
- **Every start rebuilt and then dropped a 260 MB index** (#581). `schema.sql`, which runs on every
  boot, still created `idx_play_logs_content`, which a migration drops. Starts and upgrades no longer
  pay for it.
- **Sleeping e-paper panels no longer raise "display offline" alerts** (#572). A render answer records
  when the panel is next due, and the heartbeat sweep, the offline email and the alert channels
  measure lateness from that. One poll writes one telemetry row, not two.
- The `.env.example` header said the file is never loaded. `npm start` loads `server/.env`; pm2,
  systemd and `node server.js` do not. It now says where settings go (#578).
- A rooms test depended on what UTC's tomorrow was (#573).

## 2.5.1

Thanks to the people whose reports this release fixes: @PowerSprout and カタカナ.

### Added

- **`/player/check`: which player can this screen run?** Open it on a screen whose browser shows an
  empty setup page or never shows a pairing code. It runs on very old browsers, lists what this one
  supports, and names the address to use: `/player`, `/player/legacy`, or neither (use a player box on
  HDMI instead). Added as a troubleshooting step to the README and the Samsung and LG guides. Prompted
  by a Samsung DM48E (SSSP 3) whose URL Launcher showed an empty page.
- **Watch a display from any browser, without pairing it (view-only access).** A display's page has a
  new **View-only access** card on Device Info. A workspace admin turns it on and gets a share link
  (`/view/…`). Anyone holding the link sees what that display shows, in step with it: no controls, no
  device details, nothing else from the workspace. A viewer is not a display: it never pairs, never
  counts toward your plan and never appears in the displays list. Off for every display until an
  admin turns it on.
  - **Regenerate link** revokes the old link at once. Turning access off disconnects every open viewer
    within a few seconds, with "This view is no longer available".
  - **Allowed networks** (optional) let devices on your own ranges (e.g. `192.168.1.0/24`) open the
    display's network address with no link at all. Ranges are validated. Behind a reverse proxy, set
    `VIEW_TRUSTED_PROXIES`, otherwise only the real connecting address counts.
  - Turning it on or off, creating or regenerating the link and changing networks are recorded in the
    activity log. Editors, viewers and API tokens cannot change it.
  - `VIEW_ONLY_ENABLED=false` removes the feature from a server. On by default for self-hosted.
  - Pairing, `/player`, `/player/legacy` and the vMix web-player URL work exactly as before. Old
    browsers get the ES5 build with `?legacy=1`.
- **Certified Hardware: the Fire TV Cube (3rd Gen) is certified**, from 2.5.0 (AFTGAZL, tested at
  1920x1080). Its HDMI input can be shown live in a playlist. The live picture cannot be captured, so
  screenshots and previews show that area black.
- **Certified Hardware: a new "Compatible per manufacturer" list.** The 88 Fire OS models on Amazon's
  device list are shown, one row each, with their model numbers. These are not Certified Hardware and
  carry no support commitment: ScreenTinker has not tested them. Models sold on amazon.com have a
  where-to-buy link.
- **Social walls can show pictures only.** A new **Show the post text** option sits next to **Show the
  author**. Turned off, captions are not shown (or even sent to the screen), posts without a picture
  are skipped, and the ticker shows each post's picture instead of its text. That suits an Instagram
  feed as a promo strip beside the main content. On by default, so existing walls are unchanged.
- **Social walls: the play icon on videos can be turned off.** A wall shows a reel's or video's
  picture, not the video, and nobody can tap a sign, so the play icon read as broken. **Mark videos
  with a play icon** is on by default; turned off, the picture shows without it. Reported by カタカナ.
- **Plans can be edited from the dashboard** (Platform → Plans & sales, platform admins). Each plan
  can change its name, screen and storage limits (or unlimited), features, monthly and yearly price,
  linked Stripe prices, whether it is shown on the pricing page, and its order. **New plan** adds one,
  hidden until it is shown. The table now says whether each paid plan can actually be bought.
  - **Prices are linked, not typed.** Checkout charges the Stripe price linked to the plan, so a price
    is created in Stripe and its id pasted here. The save is refused while the shown amount, the
    currency (USD), the interval or an archived Stripe price disagrees. Without Stripe configured
    (self-hosted, alpha) prices are display-only and the dialog says so.
  - **Who it reaches is shown first.** The dialog says how many accounts are on the plan and how many
    pay. Lowering a limit asks before saving, and paying customers keep the Stripe price they
    subscribed with.
  - **Free stays free.** Expired trials and lapsed subscriptions land on it, so its price stays $0
    and it cannot be linked to a Stripe price. One Stripe price cannot be linked to two plans.
  - Every change is recorded in the activity log, field by field.
- `PUT /api/admin/plans/:id`, `POST /api/admin/plans` and `GET /api/admin/plans/:id/impact`. The
  old `PUT/POST /api/subscription/plans` routes now apply the same validation and Stripe checks, and
  are limited to platform admins.
- **Room displays speak the room's language.** The page's own words (Available, In use, Book,
  End meeting, the schedule and every refusal) now come in the dashboard's ten languages. A new
  **Language on the screen** setting picks one; left on its default, each screen uses its own
  language, so one widget can serve rooms in two countries. hi/ja/zh are best-effort. Reported by
  @PowerSprout.

### Changed

- **The Content Library is rebuilt around the content.** A populated library now opens on its
  content, not on a stack of forms.
  - **Navigation:** All content, Recently added (the last 7 days) and Unused, each with a count, and
    the folder tree. A folder still shows the items filed directly in it, and a search still spans
    the whole workspace.
  - **Toolbar:** search, type, status and usage filters (removable chips, Clear filters), sort, and
    a grid or list view. The view is remembered in this browser.
  - **One result set:** the grid and the table share the results, the selection and the open item,
    and are paged by the server ("Showing 1–48 of 312 items").
  - **Table:** sortable Name, Type, Duration and Dimensions headers, with direction shown.
  - **Content details:** opening an item shows a side panel with its preview, status, name, folder
    and tags (saved with an explicit Save, with a warning before unsaved changes are dropped), its
    real details, and the playlists that use it, each a link.
    - **Replace file** keeps the item's identity, so every playlist keeps it. It is offered only for
      stored files.
    - On a narrow screen the panel becomes a drawer.
  - **Add content:** one button opens a modal with the upload zone and a tile for every source the
    server supports: Media URL, YouTube, Google / Microsoft (one document, or a SharePoint/OneDrive
    folder sync), Live stream, HDMI input and Canva. Canva shows only where it is set up or can be,
    and still connects and disconnects.
    - Each tile opens its form in the modal, with Back. Values are kept, typed input is not lost
      without a warning, and links are checked inline the same way the server checks them.
    - The footer shows the **destination** folder, which every form and upload uses.
    - A PDF says, before it starts, which folder and playlist it will create.
  - **Uploads:** files are uploaded one at a time with their own progress: uploading, processing,
    then ready or failed with the reason, plus Retry and Cancel. One bad file no longer stops the
    rest. Uploads keep going while you browse.
    - Dropping files anywhere on the results uploads them to the folder you are in. An empty library
      keeps a large upload invitation.
  - **Bulk actions:** checked items can be moved, tagged (new bulk tag endpoint), added to a
    playlist (items that could not be added are listed with the reason) or deleted. The delete
    confirmation lists what each item is used in. Changing the folder or the search clears the
    selection, and says so.
  - Edit, Delete, History, preview, the expiry date, Canva sync and the other per-item actions are
    in each item's menu. They are no longer buttons on every card.
- **Hold screens are added from the playlist they belong to:** a playlist's new **Add hold screen**
  adds a freeze or blank step of the length you choose, reusing one hold per mode. The library no
  longer has a Hold card. Existing holds are untouched and can be filtered for.

### Added (server)

- `GET /api/content?envelope=1` returns `{ items, total }`. The plain array is unchanged for every
  other caller.
  - Each item carries its playlist count and whether anything at all uses it.
  - New `scope`, `usage` and `status` filters, and more sorts, each ending on the id so pages never
    swap equal items.
  - `GET /api/content/library-summary` gives the navigation counts. `GET /api/content/:id/usage`
    lists the playlists that use an item, plus counts of its walls, schedules, screen defaults,
    corporate fallbacks, widgets and slide decks.
  - "Unused" means none of those, not merely "in no playlist".
- `POST /api/content/batch/tags` adds or removes tags on up to 500 items, all or nothing, like batch
  move and delete.
- `POST /content/remote`, `/youtube`, `/hls` and `/hold` accept a `folder_id` in the same
  workspace.

### Fixed (Android player)

- **A scheduled "screen off" lasted half a second.** Waking a screen (Screen On, a relaunch, or a
  schedule's own "on" time) left the player's window set to show over the lock screen and turn the
  screen on, so locking it to blank the panel lit it straight back up. The player now clears those
  before it blanks, scheduled or by Screen Off, and drops "keep screen on" before locking rather than
  after.

### Fixed (dashboard)

- **The display power schedule could not be set on a screen whose player cannot blank yet.** Every
  control was disabled but looked clickable, under a note meant for groups. The schedule can now be
  set and saved, and the page says it starts working once the screen updates its player (2.1.6 or
  later on Android). The server already accepted it, and screens receive it with their content.
- **"All weekend" saved an empty power schedule.** It ends at 24:00, which a browser time field
  cannot hold, so the row was blanked and then silently dropped on Save. A row can now be **All day**,
  an end at midnight is shown as 00:00 and saved as 24:00, and a row that cannot be saved (no day
  ticked, or a time missing) stops the Save with a message naming it, instead of disappearing.

### Fixed (server)

- **A screen left on an old beta build could never update.** The beta slot still held a test build
  from weeks earlier, so a screen opted into beta was told it was up to date with it, while unticking
  beta then offered it nothing at all. A healthy screen stayed on that build, missing every feature
  since, including the display power schedule. A beta older than the stable release no longer counts,
  so opted-in screens get stable. A screen that was on the beta channel and is switched off it now
  updates to the release.
- **Grafana dashboards on screens showed Grafana's own sidebar and toolbar** (and, on a fresh
  Grafana 13, an announcement dialog over the dashboard). ScreenTinker asked for kiosk mode as
  `kiosk=` with an empty value, which Grafana does not treat as kiosk mode; it now sends a bare
  `kiosk`. Single-panel widgets were not affected. Found filming the 2.5 release video against
  Grafana 13.0.
- The **Videos** type filter no longer includes HDMI inputs, and **Web / remote** no longer includes
  holds or HDMI inputs.

- **Ending a meeting at a room display now frees the room on screen at once.** A meeting booked
  and ended in the same minute kept saying "In use" for up to a minute, because the calendar needs
  it to last at least a minute. A calendar answering a moment behind after a booking or an end
  was also cached as fresh for a minute. The panel now shows what it just did. A forced calendar
  read after a change also no longer reuses a read that began before the change. Reported by
  @PowerSprout on a ThinkSmart View.

## 2.5.0

Thanks to the people whose reports this release fixes: @xela1978, JackyL, Mr. Car [MHA], J.O. and
カタカナ. Every commit in it was authored by the ScreenTinker team.

### Added

- **Automation: hooks, Zapier, Alertus and InformaCast** (new Automation page).
  - A **hook** is a secret web address another system calls. A call can raise or clear an emergency
    alert, fire a trigger, update a table, or switch screens to a playlist for a while. A fire panel,
    a building system or a script can call it; no account is needed.
  - **Mass notification systems.** Alertus, Singlewire InformaCast and anything that sends CAP 1.2
    can raise alerts on screens. The same alert sent twice shows once, and a cancel clears it.
  - **Zapier.** Zaps can start when a screen goes offline or comes back, when an emergency alert is
    raised or cleared, or when content is approved or a playlist is published. Zap actions can raise
    alerts, switch playlists, fire triggers and update tables. Make and n8n can use the same API.
  - Hook addresses are shown once and stored only as a fingerprint. Signing is optional, and every
    call is logged. See `docs/automation.md`.
- **Social walls: real posts from Instagram, Facebook, YouTube, X, Bluesky and Mastodon** (menu →
  Social feeds, and the Social wall widget). The old Social Feed widget only ever said "Configure
  API key"; existing ones now ask you to choose a feed.
  - A feed collects posts from up to 10 sources: accounts, hashtags, a Facebook Page, a YouTube
    channel or playlist, or a search. Bluesky and Mastodon need no setup. For the others, an
    organization admin adds your own access token or key in Settings → Social connections. Tokens
    are stored encrypted and never shown again; Instagram tokens renew themselves.
  - **Moderation:** show new posts straight away, or approve each one first. You can also hide a
    post at any time, hide posts containing blocked words, show only posts with pictures, and
    leave out old posts. A hidden post never comes back by itself, and posts their authors delete
    disappear from the wall.
  - **Three layouts:** one large post at a time, a rotating grid, or a scrolling ticker for a strip
    zone. All work in portrait and landscape.
  - **Screens never contact a social network.** Your server fetches the posts and keeps copies of
    the images, so a wall keeps showing its last posts when the internet is down. Post text is
    always shown as plain text.
  - LinkedIn and TikTok are not supported; `docs/social-feeds.md` explains why, and covers each
    network's setup, permissions, costs and limits.
- **Meeting-room displays** (Widgets → Room Display).
  - The screen outside a room shows **Available** or **In use** in large type, the meeting in
    progress and time left, the rest of today's meetings, and when it is next free. Portrait or
    landscape, readable from across a corridor, and not reliant on colour alone.
  - Reads **Microsoft 365** room mailboxes or **Google Workspace** resource calendars through your
    organization's own app or service account (Settings → Meeting rooms), or any calendar
    published as an ICS address.
  - On touch screens running the Android, web or Raspberry Pi / Windows player, people can **book
    the room now** (15, 30 or 60 minutes, never into the next meeting) and **end a meeting** booked
    there. Organizations can also allow ending any meeting, and **release rooms nobody checks in
    to**. Both are off by default.
  - Private meetings show as "Private meeting", or every meeting as "Reserved"; hidden details
    never leave the server. Panels keep switching between free and busy on time with the network
    down. See `docs/room-booking.md`.
- **Audience counting: how many people looked at a screen, and for how long** (Audience, under
  Insights). Off by default.
  - An organization owner or admin allows it, then switches it on for screens or groups. The
    screen's camera and a detector built into the player count faces looking at the screen, per
    minute and per item on screen. The report shows impressions, how long people looked, and
    impressions per play, by content, screen, playlist, hour and day, with CSV export.
  - **No picture or video is stored or leaves the screen, and nobody is recognised.** Only counts
    are sent, and the server refuses anything else. A small camera icon shows on screens that are
    counting (you can turn it off). Counts are kept for 90 days by default.
  - Android players need no extra download. **Raspberry Pi and Windows players count with an
    optional add-on** that you choose when installing, and it's **off by default**. On Windows it's
    the **Audience counting add-on** checkbox (silent installs: `/MERGETASKS=audience`). On a Pi,
    answer **y** at the installer's prompt, or pass `--audience`, or run
    `sudo screentinker-pi audience-addon install` later.
  - The add-on is about 54 MB. It comes from your own server and is checked against the checksum
    the server publishes. It needs a USB webcam (a Pi camera module isn't supported) and, on a Pi,
    64-bit Pi OS.
  - The server hosts the add-on at `/download/audience-addon/<platform>`. Build it with
    `native/packaging/audience/build-addon.py`.
  - See `docs/audience-counting.md`, which includes a notice to put up.
- **Mac and iPad/iPhone players (beta).**
  - **Mac:** the native player that runs on Raspberry Pi and Windows now runs on macOS 12 or later, as
    `ScreenTinker.app` in a .dmg on your instance's download page. It plays from its own offline cache
    and does zones, transitions, video walls, triggers, screen on/off, volume and the remote terminal.
    `--install-autostart` starts it at login and restarts it if it crashes.
  - **iPad and iPhone:** a new app shows your server's player full screen and keeps the device awake,
    with an orientation lock. Distribute it through TestFlight or device management, and lock it with
    Guided Access or Single App Mode.
  - Both are new and have only been tested in CI so far. Neither can be rebooted or updated from the
    dashboard: update a Mac from the .dmg or with device management, and the app updates through Apple.
    iOS gives an app no media volume or offline media cache, so those controls do not appear for it.
    See `docs/macos-player.md` and `docs/ios-player.md`. Apple TV is still not supported
    (`docs/tvos-player.md`).

- **SAML 2.0 single sign-on for organizations** (Settings → Single sign-on → Add provider →
  SAML 2.0).
  - Paste your identity provider's metadata, give it the entity ID and ACS URL that Settings
    shows, and verify your domains. Okta, Entra ID, ADFS, Google Workspace and OneLogin all work
    this way.
  - Every sign-in must carry a signed assertion, answer a sign-in we started, be addressed to us,
    and be used only once. The email must be in one of your verified domains.
  - Signing in is otherwise the same as with OIDC: **Require SSO**, joining your organization on
    first sign-in, and the same protections against account takeover all apply. See
    `docs/sso-setup.md`.
- **Import designs from Canva, and keep them up to date** (Content → Canva).
  - Each person connects their own Canva account. Pick a design, choose its pages, and import
    them as images (one per page) or as one video, optionally with a playlist in page order.
  - Imported items stay linked. When the design changes in Canva, they update within 30 minutes,
    or straight away with **Sync now**. Updates go through the same path as **Replace file**:
    screens re-download, history keeps the old version, and approval applies.
  - Org admins add their Canva integration in Settings, or operators set `CANVA_CLIENT_ID` /
    `CANVA_CLIENT_SECRET` for the whole server. See `docs/canva.md`.
- **Google and Microsoft documents on screens.**
  - A new **Cloud document** widget shows a Google Slides, Docs or Sheets file, or a PowerPoint,
    Word or Excel file from OneDrive or SharePoint, through the provider's own viewer. Paste the
    share link, published link or embed code (Content → Google & Microsoft documents). Slides
    advance and loop on their own; Docs and Sheets reload every few minutes.
  - **SharePoint & OneDrive folder sync** keeps a folder's images, videos and audio in the content
    library, with an optional playlist in file-name order:
    - new files are added
    - changed files are replaced, so screens pick up the new version
    - removed files are taken out
  - The folder sync uses your organization's own Microsoft Entra app (Settings → Microsoft 365),
    so files are read with permissions your admins control. See `docs/cloud-documents.md`.
- **Grafana, Power BI and Tableau dashboards on screens**, with the new **BI Dashboard** widget.
  - An organization admin adds the organization's own Grafana token, Power BI app or Tableau
    connected app in **Settings → BI dashboards**, and editors pick a dashboard from it. A public
    link also works: a Grafana public dashboard, Power BI "Publish to web", or Tableau Public.
  - Credentials stay on the server. Screens get a rendered image (Grafana) or a short-lived,
    view-only token (Power BI, Tableau).
  - Grafana images refresh on a schedule and stay up when Grafana is down. Power BI pages and
    Tableau sheets can rotate.
  - See `docs/bi-dashboards.md`, including what each service needs set up on its side.

- **New player versions roll out in waves, and stop themselves if they're bad** (Platform → Player
  rollouts).
  - A new Android, Raspberry Pi or Windows player now goes to about 10% of that platform's screens
    first, then 50%, then everyone. Each wave waits until the screens that updated look healthy.
  - If updated screens crash repeatedly or go dark after updating, clearly more than the rest of
    the fleet, the rollout **halts automatically** and platform admins are emailed. A site-wide
    outage doesn't count against a release.
  - **Pi and Windows roll back automatically**: screens on a halted version are given the previous
    one again. **Android can't go back to an older version**, so there a halt stops the spread and
    the fix is a newer build.
  - Pause, resume, release to everyone, halt and clear a halt from the Platform area. Beta-channel
    screens and Force update skip the waves.

- **QR codes that count scans** (Create → QR codes).
  - A tracked link is a short address (`/q/…`) that opens your page and counts the scan: totals,
    the last 30 days, and iPhone / Android / other.
  - Use one on a slide (QR element → Tracked link) or download its QR as SVG. Change where the
    link goes at any time, and the QR on screens and in print keeps working. Switch a link off and
    scans see "no longer active".
  - Nothing about the person scanning is stored: no IP address and no browser details. Link
    previews from chat apps aren't counted.

- **Play an item depending on the weather, or the area, where each screen is.**
  - Give a screen a location (Display → Info → Location: search a city or address).
  - New playlist item conditions: **Weather where the screen is** (clear, cloudy, rain, snow,
    thunderstorm, fog, or a temperature above or below a value in °C or °F) and **Where the screen
    is** (within or outside N km of a place).
  - Each screen is judged at its own location, so one playlist shows the umbrella ad only where
    it's raining, or a regional offer only in that region. Weather is checked every 15 minutes.
  - A screen with no location plays weather-conditioned items, but never area-limited ones.
  - These conditions are applied by the server, so every player supports them without an update.
    When the weather changes, the screen's playlist starts again from the first item.

- **Offline alerts to Slack, Microsoft Teams, PagerDuty, email or a webhook** (Automate → Alerts).
  - Each channel says when to alert (offline for N minutes, and back online), and for which
    screens: all, some groups or some screens. One message per outage, and "back online" only
    after an offline alert went out.
  - PagerDuty incidents close themselves when the screen comes back. Webhooks can be signed with
    a shared secret (`X-ScreenTinker-Signature`).
  - **Send test** checks a channel. A failed delivery is retried, and the error is shown on the
    channel.
  - Webhook addresses and PagerDuty keys are never shown again after saving. Only workspace
    admins can add or change channels.
  - The owner's offline email is unchanged.

- **Menu boards** (Widgets → Menu Board), for restaurants, cafés and bars.
  - Sections and items with one or more prices (Small / Large, Glass / Bottle), descriptions,
    photos and dietary tags (V, VG, GF, DF, nuts, halal, spicy, new, popular), with a key on screen.
  - Mark items sold out in the editor, or from a till or phone with
    `PATCH /api/widgets/:id/menu-items/:itemId`. It shows on screens at once, even when approval is
    required.
  - Sections that show only at certain times (breakfast until 11:30, happy hour), by each screen's
    own clock.
  - Four looks (dark, light, chalkboard, bold), an accent colour, any currency. The columns fit the
    screen in landscape or portrait, and a long menu turns pages instead of being cut off.
  - Start from a café, burger bar or bar example, or keep the menu in a Google Sheet or CSV data
    source with columns like section, item and price. Edits to the sheet reach the screens on the
    next sync.

- **Device tags and dynamic groups.**
  - Give a screen tags (Display → Tags, or the API) and filter the Displays page by them.
  - A group can fill itself from **rules**: tag is or is not, name contains or starts with,
    platform, timezone. Matching screens join, and leave when their tags change. Anything assigned
    to the group follows: its playlist, schedules, triggers, emergency alerts, power schedule and
    sync. Group → **Rules** shows which screens match before you save.
  - Screens on a video wall never join a group. A tag change that would change which head office
    playlist a screen plays is refused for store users, as moving the screen by hand would be.
  - Tags survive deleting and re-pairing a screen, so it rejoins its groups.
- **Emergency feeds: public CAP alerts on your screens automatically** (Automate → Emergency feeds).
  - Subscribe to an alert feed: the US National Weather Service by state or zone, MeteoAlarm for
    38 European countries, or any CAP 1.1/1.2 feed (a CAP document, an Atom/RSS index, or NWS
    GeoJSON).
  - While an alert matches the feed's filters (minimum severity, alert types, areas), every screen
    in its scope shows it instead of its playlist: a full-screen alert card with the headline, the
    area, what to do and until when, colour-coded by severity. You can pick a playlist instead.
    Screens go back when the alert is cancelled, replaced or expires.
  - Scope it to all screens, some groups or some screens. **Test feed** shows what would be on
    screens before you save.
  - If the feed can't be reached, alerts already showing stay up until they expire.
  - Workspace admins only. A head office emergency alert still takes priority.

- **A video wall now works like one big screen.** See `docs/video-walls.md`.
  - **Zones on a wall.** A wall can take a layout: put content anywhere on it, in one screen,
    across a bezel or over the whole wall. **One zone per screen** builds the obvious layout in one
    click, and the zones are drawn over the wall editor's canvas.
  - **Screens can take turns.** Every zone runs on one shared clock, so "video A on screen 1, then
    video B on screen 2, then A again" is two zones with a **hold** between their videos. The wall
    stays in step with no screen in charge, including while the server is unreachable.
  - **Hold items** (Content → Hold): show nothing new for a set time, frozen on the last frame or
    blank. They work on any screen, not only walls.
  - **Live view.** The wall page shows every panel's picture where the panel hangs, and the wall's
    card on Displays shows the same.
  - **Commands to the whole wall** (screen on/off, restart, update, reboot, shut down), counted per
    panel.
  - **Schedules for a wall.** A schedule can target a wall; every panel switches together on one
    clock. A schedule on a single panel of a wall is refused, because it switched that panel alone
    and tore the picture.
  - **Snapping** in the wall editor (screens to each other, the player box and the bezel gap) and
    in the layout editor (zones to each other, the canvas and, for a wall, the screen seams). Hold
    Alt to place freely. The layout editor also takes the canvas size, draws very wide wall shapes
    correctly and has a layer field for overlapping zones.
  - Thanks to J.O. (Discord) for the question that started this.

- **Live input: show the screen's own HDMI IN as a playlist item.**
  - On an Android TV box with an HDMI input, such as the Fire TV Cube (3rd gen), whatever is
    plugged into it plays like any other item: a cable box, a console, another signage player.
  - Add it from Content → **Live input (HDMI IN)**. It plays full screen or in a zone, and other
    zones can be layered on top of it, such as a channel logo or a lower-third.
  - Only screens that actually have an HDMI input receive it. Every other player skips it and plays
    the rest of the playlist.
  - The live picture can't be captured, so dashboard screenshots show a "Live HDMI input" card in
    its place, with everything around and above it captured normally.
- **Storage backends: local disk, S3 and S3-compatible stores, Azure Blob.** Media — each file, its
  thumbnail, subtitle and retained revision copies — can live in Amazon S3, any S3-compatible store
  (MinIO, Garage, Ceph RGW, SeaweedFS, R2, B2, Wasabi, Spaces) or Azure Blob. With nothing
  configured nothing changes: uploads land on local disk exactly as before. See `docs/storage.md`.
  - **Three levels.** A workspace's new uploads go to the workspace's own choice, else its
    organization's, else the instance default:
    - **Instance:** set from the environment (`STORAGE_PROVIDER`, `S3_*`, `AZURE_STORAGE_*`) or by a
      platform admin under **Platform → System → Instance storage**. The environment wins when set,
      and the card says so.
    - **Organization:** org owners and admins, under **Settings → Where media is stored**.
    - **Workspace:** a workspace can store its media somewhere else, in a profile of the
      organization or one of its own that no other workspace can see. Org admins can always set
      this. Workspace admins can too, but only if the organization turns on *Workspace admins may
      choose their own workspace's storage*, which is off by default.
  - **Live migration.** *Move media here* copies and verifies every file while screens keep playing
    from the existing copies; *Switch* makes the new copies primary while the old ones stay
    readable; *Remove old copies* deletes them only where another ready copy exists. A restart
    resumes a copy and never switches or deletes anything by itself. A move covers either one
    workspace, or the whole organization except workspaces that have their own storage.
  - **Any available copy.** A file with several copies is served from the first one that answers; a
    failing store is skipped, and a dead one is not retried for 60 s.
  - **Attach an existing bucket** read-only and import objects by reference (never modified or
    deleted) or by copy.
  - **Screens are unchanged.** Players keep fetching the same URLs; the server serves them from the
    bucket. A new `file_url` field offers a presigned direct link when the screen can reach the
    bucket. Screens on a network that cannot reach the bucket are always served by the server.
  - Storage keys are encrypted with the server's JWT secret and never shown again; changing
    `JWT_SECRET` means re-entering them. Endpoints go through the SSRF guard: cloud metadata is
    always refused, and loopback and private networks are refused unless the profile allows them.
  - Database: new tables `storage_profiles`, `content_locations` and `storage_migrations`, plus
    nullable columns. All additive; nothing is backfilled at boot.
  - New dependencies: `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` (Apache-2.0), and
    `@azure/storage-blob` (MIT). Each is loaded only when its provider is used.
- **New screens get the right time zone.** A Raspberry Pi set up without the Imager's locale
  settings is on UK time (Pi OS's default), and schedules ran on it.
  - On screentinker.com, the installers ask the server which time zone it sees the screen in
    (`GET /api/public/timezone`, answered from Cloudflare). No outside location service is used.
  - On a self-hosted server, which can't tell where a screen is, pairing a screen that's still
    on a default zone (UTC or Europe/London) sets it to the time zone of the browser you pair it
    from. The dashboard sends the zone name only.
  - A zone you set on the screen, or chose on the device, is never changed. Players that can set
    their own clock get this: the Raspberry Pi, Linux and Windows players.
  - Fixed along the way: what a new screen says it can do is now recorded as soon as it shows a
    pairing code, not only after its first reconnect.
- **Raspberry Pi 4 Model B is Certified Hardware** (certified with limits, from 2.5.0), on the
  native player under Pi OS Trixie Lite and Desktop. The limits: it needs a supply that holds
  5.1 V at 3 A, and it was tested on one screen at up to 1920x1200. See
  `/certified-hardware#raspberry-pi-4-model-b`.

### Fixed (Android player)

- **A newly paired screen could wait up to a minute before it started downloading its playlist.**
  It now asks for its playlist as soon as the player screen opens after pairing.

- **A screen deleted from the dashboard stayed on "Waiting for content" instead of showing a new
  pairing code** (#508), whenever it had last been paired through the pairing screen. The pairing
  screen, closing late, removed the main screen's handlers along with its own. The same late close
  also stopped reconnects from clearing the status and re-reporting downloads, and the re-pair
  screen's code and countdown no longer showed when it opened. Thanks to @xela1978 for the report
  and the diagnosis.
- **A web, widget or YouTube item no longer shows "webpage not available" when the network
  drops.**
  - A page that fails to load is hidden instead of showing the browser's error page, and it keeps
    retrying in the background.
  - While the screen is offline, the playlist skips items that need the network, as long as
    something cached can play instead. When the connection comes back, the full playlist returns
    on the next advance.
  - If nothing cached can play, the standby image covers the screen after 30 seconds of failed
    loads.
  - A page that had already loaded, such as Google Slides, keeps showing.
  - "Offline" means the connection to the server is down or a page just failed to load. Android's
    own network check is not used, because it can take minutes to notice a disconnected modem.

  Multi-zone layouts get the hidden-page part only.
- **The Android player now deletes downloaded media nothing uses any more.**
  - Before this, removing an item from a playlist or the library left its file on the screen
    forever, until small devices such as a Fire TV Stick ran out of space and new downloads
    failed.
  - A file is deleted after 7 days in which no playlist, trigger or standby image on the screen
    refers to it, so schedules that switch playlists don't download the same media again every
    day.
  - When free space is low, unused files are deleted straight away.
- **Zones now keep their layering when they change item.** A zone's new item used to go on top of
  every other zone, so `z_index` only held for the first item. Side-by-side zones never noticed;
  overlays such as a logo over a video did.

### Fixed (Raspberry Pi native player)

- **On Pi OS with a desktop, the player could fail to start at login with nothing on screen.**
  The desktop session runs on Wayland, and Qt's Wayland support is a separate package
  (`qt6-wayland`) that the player didn't depend on. Without it, Qt aborted before drawing
  anything. The package now depends on it, and the player falls back to X11 (through Xwayland) if
  Wayland still can't be used.
- **Running `sudo screentinker-pi setup URL` by hand on a desktop Pi switched it to Lite mode.**
  `setup` now detects the mode the same way the installer does when `--mode` is left out. Asking
  for `--mode lite` on a Pi that boots to a desktop prints a warning, because the desktop keeps the
  screen and the Lite service can't draw on it.
- **On Pi OS Lite, installing the native player (menu option 3) stopped partway with no error.**
  Right after printing "Native player mode: lite" it looked up the desktop's autologin user in a
  file Lite doesn't have, and that failed lookup ended the script. An earlier browser kiosk was
  left in charge of the screen and the player was never set up ("No server configured"). The
  lookup no longer stops the install. Thanks to JackyL (Discord) for the report.
- **Pi OS Lite played no sound.** Debian's Qt plays audio only through a sound server, and the
  Lite player runs without a login session, so none was ever started ("No audio device
  detected"). The package now brings PipeWire and starts it for the player at boot. Sound plays
  on every output at once (both HDMI ports and the headphone jack), so whichever one has a
  speaker plays it.
- **A screen turned to portrait cropped landscape content to its middle third** (Raspberry Pi,
  Windows and macOS players). With no fit chosen, these players filled the screen and cut off what
  spilled over; Android and the web player show the whole picture. They now do too. A fit you set,
  and a zone's own fit, are unchanged.
- **Transitions now play inside layout zones** (Raspberry Pi, Windows and macOS players). They used
  to run only on a fullscreen playlist, and zones cut straight to the next item. Each zone now
  transitions on its own; a zone showing one item never transitions into itself. Video-wall zones
  still cut, on the wall's shared clock. Android and the web player still cut in zones.
- **Pi OS Desktop played video sound on the headphone jack only, never HDMI.** The desktop player
  runs as the login user, who was left on the Pi's default output. Setup now sends that user's
  sound to every output at once too, from the next login.
- **A black frame flashed when a video started.** The player showed a video a fixed 120 ms after it
  started playing, and the Pi's hardware decoder takes 91-115 ms to produce its first picture, so it
  was a close race. It now waits for the first picture.
- **Transitions didn't show on the Pi.** Every transition failed to start on the Pi's OpenGL ES
  graphics and the screen cut straight to the next item. The player now picks a shader build
  that works on OpenGL ES; other players keep the one they had.
- **Changing a screen's time zone from the dashboard didn't take effect until the player
  restarted.** Schedules on a screen with no time zone of its own ran on the old zone until
  then. The player now switches straight away.
- **Pis set up without the Imager's locale settings ran their schedules on UK time.** Pi OS's
  default time zone is Europe/London. The installers (and `screentinker-pi setup`) now turn on
  network time and set a real time zone: `--timezone Area/City` if you give one, the zone you
  already chose if there is one, otherwise the zone your ScreenTinker server sees the Pi in.

### Fixed (video walls)

- **A wall panel that restarted without the server played the whole picture uncropped** until the
  server answered. The wall setup is now kept on the panel and restored before the first frame.
- **Changing a wall's geometry, or a screen's layout, only showed at the next item.** A wall looping
  one video never showed it at all. It now redraws straight away.
- **The wall page said "2 of 2 not online" for a wall whose panels were all healthy.**
- **A web-player wall went black for a moment at every switch between images and videos.** The
  outgoing picture now stays up until the next one is ready, as on a single screen, and the wall
  stays in sync across the switch. YouTube, live streams and widgets on a wall still switch the old
  way.
- **The wall's Live view showed the whole picture on every web-player panel** instead of that
  panel's part. A web player's screenshot now matches what the panel shows, including rotation and
  wall zones. Android, Pi/Windows and BrightSign capture the real screen and were not affected;
  Tizen still has this for images.

### Fixed (Samsung Tizen player)

- **A playlist update with no media deleted every file the TV had downloaded.** The server sends
  an empty playlist for a screen with nothing assigned, an unpublished playlist, or a published
  playlist it fails to read, and the TV treated each one as "delete everything". It then had nothing
  to play offline until it had downloaded it all again. An update with no media now leaves the
  cache alone, as on the other players.
- **The setup screen could not be finished with a TV remote.** Down in the Server URL field only
  moved the cursor, so the Connect button was reachable only with a USB keyboard's Tab, and the
  on-screen keyboard's Done key just closed the keyboard. Down and Up now move between the field
  and Connect, and Done connects like Enter. "Change server" also puts focus in the field. Thanks to
  Mr. Car [MHA] for the report.

### Fixed (server)

- **A tag typed with a leading `#` (such as `#lobby`) was silently dropped.** Tags are shown with
  a `#`, so people type one. It's now ignored and the tag is kept.
- **Adding or removing a screen in a synced group left the other members out of step** until
  something else re-sent their playlist. They're now updated straight away.
- **Mesh replication missed edits to device settings added after it was turned on.** Its change
  tracking listed the device columns once, when it was first set up. It now refreshes itself when
  the table changes.
- **Deleting a screen didn't reach the screen.** It carried on showing its old content until it
  next reconnected or restarted, so the pairing code needed to re-pair it wasn't there. The screen
  is now told straight away and shows its pairing code.
- **A deleted screen now removes the media it downloaded** (Android, Pi/Windows, Tizen and the web
  player). Files used by its triggers are kept, so a trigger can still fire from local storage.
  This happens only for a delete from the dashboard. A screen the server simply doesn't recognise,
  for example after restoring an older backup, keeps everything, so a restore can't wipe the
  whole fleet.

- **The standby image never reached Android screens unless it was also in a playlist.** The
  Android player downloads it like any other media so it can show offline, and the server refused
  that download because the image wasn't in a playlist or widget. A device's standby image now
  counts, scoped to the device's own workspace. Found while testing the offline fallback above.
- **The NOC drew every telemetry-only child server as "down"** while it was reporting every minute
  (since the NOC shipped). It compared the link's freshness against a value that is never returned.
  Replicating children were not affected.
- **Mesh: a child that redials now replaces its old connection at once.** The parent used to keep
  the old socket half-open until its ping timeout (30 s), logging a false "ping timeout" disconnect,
  and a read, write or content offer in that window could go to the dead socket and time out.
- **Mesh: a child now logs why its link dropped** (for example "ping timeout" or "transport close")
  instead of "unknown".

Thanks to カタカナ for the report and for the approach, which they had already tested on Fire TV
and Fire tablets in their fork.


### Hardened before release (review of this release's new features)

The features added above were reviewed before release, and these were fixed (#529–#539):

- **BI dashboards:** every Power BI, Tableau and Grafana page now runs in a sandbox. Before, a
  Tableau server address an organization admin entered could run script on the dashboard's own
  site. On hosted ScreenTinker, a Tableau address must be on `online.tableau.com` unless a
  platform admin adds it. Rate limits now count only cache misses, per screen, so a large wall no
  longer goes blank.
- **Automation:**
  - A malformed Zapier request could stop the server; it now gets a 400.
  - An emergency alert that was cleared can be raised again straight away. Before, the same alert
    sent again within 7 days did nothing.
  - One Zap's alert can no longer move another's to different screens.
  - Webhook deliveries are shared fairly between organizations.
  - A hook's secret no longer appears in the server log.
- **SAML:**
  - Sign-in is tied to the browser that started it, which closes a login-CSRF hole.
  - The identity provider's Issuer is checked.
  - Transient NameIDs are refused with a clear message.
- **SharePoint/OneDrive folders:**
  - A folder of more than 500 files no longer removes synced media.
  - Syncs are safe on a scaled-out pair.
  - A sync pauses when its workspace, organization or creator is gone.
  - Media head office plays in a corporate playlist is only updated by someone who may change it.
    The same applies to Canva syncs.
- **Room displays:**
  - A meeting is released only while a screen that can check in shows the room.
  - A workspace admin can only pick calendars the connection lists.
  - On Google, a release declines the room's attendance instead of deleting the event.
- **Social walls:**
  - A hidden post stays hidden: it no longer reappears from a cached page or after a refetch.
  - An edited approved post goes back for review.
  - Blocked words match through zero-width characters, full-width letters and accents.
  - Hashtag walls no longer empty out a day after the last post.
- **Audience counting:**
  - "Impressions per play" counts only plays on screens that were counting.
  - Averages are weighted by how long each item was on screen.
  - Date ranges follow your time zone.
  - A camera restart mid-minute no longer loses the rest of that minute.
- **iPad/iPhone app:** the app moves to another server only when the player asks, and its
  pairing is only given to the server it was paired with. The PiP web overlay on the web player
  and on Tizen can no longer navigate the player away.
- **Mac:** a kiosk-locked Mac now restarts after Cmd+Q.
- **Deleting things:** deleting a workspace, organization or user now also deletes that tenant's
  data in all of these features. Removing a member or revoking an API token stops their Canva
  links, folder syncs and Zapier subscriptions.

### Fixed (dashboard)

- **The Content Library's "add content" row no longer crushes the upload area** (#540). With seven
  ways to add content side by side, the drop zone had shrunk to a sliver with its text one word per
  line. The upload area is now a full-width strip, and the cards wrap onto as many rows as needed.

### Upgrade notes

- Player rollouts now go out in waves, so the whole fleet updates over a few hours instead of at
  once. Set `OTA_STAGED_ROLLOUT=off` to keep the old behaviour, and `OTA_ROLLOUT_SOAK_MIN`
  (default 120) to change how long each wave waits. Rollback needs the previous package, which is
  kept from the first release after this one onwards.
- **SAML sign-in needs HTTPS.** The identity provider returns to ScreenTinker with a cross-site
  POST, which only carries the new sign-in cookie over HTTPS. Behind a reverse proxy, the server
  must see the request as HTTPS (trust proxy).
- **Power BI and Tableau reports run in a sandbox.** Check that your reports still load before
  rolling out. Turning off "Widget sandbox isolation" no longer changes this.
- **Who can do what:**
  - Only an organization owner or admin can add a SharePoint/OneDrive folder.
  - Only a workspace admin can create or delete Zapier subscriptions.
  - Hooks no longer fire on a GET unless "Allow GET" is turned on for that hook.
- **Room auto-release** only happens for rooms shown on a screen that can check in: the web
  player, Android and the Pi/Windows/Mac players on this release.
- **The Raspberry Pi audience add-on** now installs in `/usr/lib/screentinker-pi-audience`.
- The `schedules` table is rebuilt once on first start, to let a schedule target a video wall.
  Every row, column, index and trigger is kept. A table that does not look as expected is left
  alone and logged (`[migrate] wall schedules`), and wall schedules are then unavailable on that
  server. Take the usual backup before upgrading.

## 2.4.3

Three dashboard fixes, found while capturing a real 2.4.2 server for the release video. Server and
dashboard only: no player changes, no database changes.

### Fixed

- **Platform → System showed nothing about the updater (#497).** The page asked whether you are a
  platform admin without saying who you are, which always answered no, so it never fetched the
  updater's status. With the updater installed:
  - the **Updater ready** card now shows;
  - **Update Now** asks for confirmation before it queues an upgrade;
  - reloading the page mid-upgrade picks the progress back up, and a failed or rolled-back upgrade
    from the last day is shown again.

  Upgrades always needed an admin to press the button; that is unchanged.
- **Reports → Top Content showed "NaN%" completion for every item (#497).** The column divided by a
  count the report has not returned since the hourly proof-of-play rollup in 2.3.0. Nothing
  measures whether a play completed (the rollup keeps no such count, and the raw flag is set on
  every advance), so the column is removed rather than replaced with a number nobody measured. The
  raw-plays CSV export is unchanged.
- **Reports → Interactive sessions: the "Sessions per day" bars stacked down the page (#497)**
  instead of standing side by side like the other charts.

## 2.4.2

One-click upgrades from the dashboard, hosted AI slide images paid in organization credits, and
the fixes from an internal code audit and a pre-release review: tenant isolation, billing,
content and deletion integrity, and dashboard escaping.

⚠️ Read **Upgrade notes** below before upgrading a server with paying customers.

### Added

- **Update Now, through a host-side updater (#493, #496).** Platform → System → **Update Now**
  (platform admins only, never automatic) queues an upgrade. A separate root-owned updater carries
  it out:
  - It backs up the database and checks the backup's integrity, installs the release, restarts,
    and confirms the new version answers.
  - If the new version doesn't come up, it rolls back. When the new release had already started,
    the rollback also restores the pre-upgrade database and keeps the one the new release left as
    `<db>.failed-v<version>-<time>`.
  - There are two install shapes: a systemd path unit for git installs, and a `docker:cli`
    sidecar for Docker.
  - It takes only a version number from the app. "Newer" is measured against the release the
    updater finds installed, never against what the app reports. It works only inside the real
    path of its request directory.
  - The old in-app `docker compose pull` path (`DOCKER_UPDATE_ENABLED`) could never have worked
    and is gone.
  - Without the updater installed, the button shows the command to run, as before. See
    `docs/instance-updater.md`.
  - `upgrade.sh` now finds a `DATA_DIR` outside the checkout from the running unit. If the service
    is running but the database isn't where it looked, it refuses instead of skipping the backup.
- **Hosted AI slide images, paid in organization credits (#494, #495).** This is a second AI path
  beside bring-your-own-key, which is unchanged.
  - It appears only when a provider key is set in the server environment (`XAI_API_KEY`, …).
    Keys are never stored, sent to the browser or logged. With no keys, nothing is shown and
    nothing is for sale.
  - You always pick the provider, model, resolution and quality. Each image costs 2× the
    provider's price for that exact combination (1 credit = $0.01). A combination that isn't on
    the rate card is refused.
  - A paying organization gets **10% of last month's final screen bill** in included credits
    each month. They expire at month end.
  - Organization owners and admins can buy $10, $25 and $50 packs through Stripe. Purchased
    credits never expire.
  - A failure is refunded in full, a retry is charged once, and the balance never goes negative.
  - Platform operators acting as an organization can't spend its credits. Only organization
    admins see the organization's screen bill and usage. A provider's own error text stays in the
    server log. See `docs/ai-credits.md`.

### Fixed

- **Tenant isolation (audit F01, F06, F12, F24; #492).**
  - An API token's workspace binding now holds on every by-id route, the head office routes
    included, and never falls back to the token owner's other workspaces.
  - A fingerprint is never linked to an unproven `device_id`.
  - Workspace viewers can no longer create device groups or root folders.
- **Stored cross-site scripting in the dashboard (#492).**
  - Stored values are now escaped before they reach the page: widget configs, designer
    properties, report names, and device fields (audit F08, F09, F10, F18).
  - This includes the screen owner's display name and the screen size a player reports. The
    server now stores only whole pixel counts.
- **HTML bundles are sandboxed by a CSP,** so opening one at the top level gets an opaque origin
  (audit F04).
- **Content and uploads (audit F05, F11, F16, F22, F26).**
  - A refused replace no longer breaks the live item, and refusals leave no orphan uploads.
  - The resumable-upload storage allowance holds across parallel sessions and is re-checked at
    finalize.
  - Deleting an item also deletes its submissions, revisions and retained files.
- **Deleting users, workspaces and organizations (audit F20, F23).** Shared content folders survive
  their creator's deletion. A workspace or tenant delete removes its files and history, only after
  the delete has committed, and keeps files that another tenant still uses.
- **Devices (audit F07, F17, F21).**
  - #150 settings are restored at the claim, never onto a row with no workspace.
  - The heartbeat sweep never removes a provisioning device that belongs to a workspace.
  - Forgiving a device in the OTA breaker keeps its #341 no-progress counter.
- **Billing (audit F02, F03, F13, F14, F15, F25; #492).**
  - A trial that converted is held to its plan's screen limit.
  - A plan change made in the Stripe billing portal now reaches the plan, because the billed price
    is trusted over stale checkout metadata. The nightly reconcile fixes the same drift when a
    webhook is lost.
  - A subscription that Stripe reports as `canceled` or `incomplete_expired` is treated as gone,
    and a lost payment-failed webhook still starts the grace period.
  - The lapse email names the plan the customer is losing, and arrives only once the downgrade has
    actually happened.
  - Deleting a duplicate subscription no longer drops an account that is still paying.
  - **A plan an administrator grants by hand is now changed only by an administrator, or by the
    customer's own new checkout.** Previously the subscription webhooks, the nightly reconcile and
    the dunning lapse could revert it. Paid plans with no subscription and no trial are treated as
    granted by hand.
- **Refused saves are no longer reported as saved:** branding and layout saves the server refuses
  now say so (audit F19, F27).

### Upgrade notes

- ⚠️ **Screen limits on converted trials (audit F02).** Accounts that signed up through a trial
  and then paid, or later dropped to Free, used to skip the per-plan screen limit forever. From
  2.4.2 they are held to it, so screens beyond the limit show "Device Limit Reached" as soon as
  they reconnect after the upgrade. To see who this affects before upgrading:

  ```sql
  SELECT u.email, u.plan_id, p.max_devices, COUNT(d.id) AS screens
    FROM users u JOIN plans p ON p.id = u.plan_id JOIN devices d ON d.user_id = u.id
   WHERE u.trial_started IS NOT NULL AND p.max_devices > 0
     AND NOT (u.trial_started + 1209600 > CAST(strftime('%s','now') AS INT)
              AND u.plan_id = u.trial_plan AND u.stripe_subscription_id IS NULL)
   GROUP BY u.id HAVING screens > p.max_devices;
  ```

- The nightly Stripe reconcile now corrects plan drift and canceled subscriptions for every
  subscriber, at its first run after the upgrade.
- New tables (`ai_credit_ledger`, `ai_credit_reservations`) and one new column
  (`users.plan_comped`). All are additive, and 2.4.1 runs on a 2.4.2 database.

## 2.4.1

A public template gallery for the website, and three follow-ups to interactive web pages.

The interactive page changes (#491) are the ones **@visimpres-glitch** asked for on #473, each with
the design already worked out against the code and the kiosk browsers they compared it with. Thanks
again for the testing on real panels.

### Added

- **Public template gallery at `/templates` (#490)**, linked from the homepage nav and from the
  reworked "Turnkey App & Template Library" feature card.
  - Built from the official template catalog this server last accepted (signature-verified), not a
    list in the page. Templates are published to the catalog independently of releases, so a new
    one appears on the next catalog poll with no upgrade.
  - Filters: Corporate, Retail & Hospitality, Data & Dashboards, Utilities, Interactive.
  - **Interactive web preview** (`GET /api/templates/demo/<sha256>`, public): renders an installed,
    active, official template with its own defaults plus demo weather. It never reads a workspace's
    data, images or fonts, gets the same `sandbox allow-scripts` CSP as a widget on a screen, and is
    limited like the other public template routes. It previews screen shapes at their real sizes:
    1920×1080, 1080×1920 and 1920×200.
  - Never fails. With no accepted catalog (library off, or never fetched) the page serves its
    committed fallback. Also in the sitemap and `llms.txt`, with a live `/templates.md` rendition.
  - `DISABLE_HOMEPAGE=true` turns the gallery and its previews off with the homepage.
    See `docs/templates.md`.
- **Interactive web pages: "Wipe the site's cookies and storage after each visitor" (#491)**, per
  item, default on as before. Off is for information pages with nothing to protect (menus, price
  lists, maps): the cookie banner and the chosen language then stay. Each visitor still gets a
  fresh page, and history, form data, HTTP auth and the cache are still cleared.
  - Android skips the cookie and WebStorage wipe, including the wipe after a power cut.
  - The native Pi/Windows player carries every cookie of the allowed sites to the next visitor.
    Its site storage still cannot survive.
  - Tizen skips its cookie wipe.
  - BrightSign's opt-in top-level mode always wipes.
  - Storage is shared by every web page on a screen, so another item's wipe clears it too.
- **Interactive web pages: a "Still there?" choice in the widget editor (#491)**: Off, 5, 10 or 20
  seconds. Any other value set through the API is kept and shown.

### Fixed

- **Saving a webpage widget in the dashboard dropped settings the form has no field for (#491)**,
  for example `min_webview`, or an `idle_warning_sec` set through the API. The form now starts from
  the widget's existing config.
- **Interactive pages using orestbida/cookieconsent kept showing the consent banner (#491).** Its
  `cc_cookie` is now in the built-in list of consent cookies that "Keep the site's cookie-consent
  choice" preserves.

## 2.4.0

Head office playlists, smart playlists, interactive walk-up web pages on every player, moving a screen
to another workspace, and a batch of Android, login and Raspberry Pi fixes.

**@visimpres-glitch** authored 1 of the 11 commits in this release, the Android SoC temperature report
(#475). They also filed seven of the issues it closes (#471–#477), most with the diagnosis already done,
and field-tested interactive pages on RK3566 panels. Thanks also to **bwcgn** (#487), and to **r00ks**
and **JackyL** (Discord), whose native Pi reports led to the installer fix (#489).

### Added

- **Head office playlists (#488).** Org owners and admins can mandate a playlist on the whole org, a
  workspace, a group, a video wall or a single screen. Store managers fill the **local slots** head
  office leaves them, within its limits (items or seconds per slot, with an optional fallback), and
  cannot remove, skip, reorder, disable, re-daypart or mute head office's items.
  - Every screen gets its own composed flat playlist, so **no player update is needed**.
  - The server checks every write, and per-connection SQLite triggers back it up. Refusals are a 403
    with a `CORPORATE_*` code and a plain sentence.
  - **Emergency alerts** are a trigger kind only org admins can create. One plays only where the org's
    emergency switch is on **and** the screen has triggers enabled, and normal triggers are clamped
    below it. "Activate now" on the server has a hard time cap.
  - Store triggers on mandated screens default to **off**. Creating, re-targeting or re-enabling a
    mandate lists the triggers it would hide and needs "I've checked these"
    (409 `CORPORATE_STORE_TRIGGERS_IMPACT` otherwise).
  - ⚠️ Upgrade safety: at boot the server compares the old and new resolver views, and if any existing
    screen's playlist, source or layout would change it keeps the old views and turns the feature off
    (503 on corporate writes) rather than change a screen.
  - ⚠️ **Downgrading:** remove mandates and slots first. The procedure is in
    `docs/corporate-playlists.md`.
  - English strings only for now.
- **Move a screen to another workspace** (`POST /api/devices/move-workspace`, part of #488), from the
  device page or the dashboard selection bar. A **platform admin** can move a screen to another org
  (a separate confirmation, 409 `MOVE_OTHER_ORG_CONFIRM` without it), and **"Bring its playlist"**
  copies the playlist along; media files are shared, credentials cleared. Moving screens into a
  mandate (workspace move, joining a group, seating on a wall) warns when store triggers would be
  hidden, and a workspace move lists the triggers the screen loses (`DEVICE_MOVE_TRIGGERS_IMPACT`).
- **Smart playlists (#483).** A playlist that fills itself from rules over the content library: tag
  is / is not, key=value details, type, folder (with subfolders) and file name, match all or any, with
  a sort order, a maximum count and an image duration. A published smart playlist republishes itself
  when content changes, debounced so tagging 20 files restarts screens once. In approval-required
  workspaces an automatic refresh may only remove items; new matches go through review. Requested on
  Discord.
- **"Play every N" (#483).** An item can be set to come round every N seconds or minutes (10 s to
  24 h), spread evenly through the loop, per zone. "In order" playback only. Requested on Discord.
  - Fixed along the way: a nested playlist's items collided with the parent's `sort_order`, so the
    Tizen, web, Android and Pi/Windows players re-sorted them out of place.
- **Interactive walk-up web pages (#473: #484, #485, #486).** Turn on **Interactive** on a webpage
  widget and visitors can use the site (menus, catalogues, forms). The first touch holds the
  playlist; after the idle timeout a "Still there?" countdown appears, then the session is wiped
  (cookies, storage, cache, history) and the playlist moves on.
  - Cookie-consent choices can survive the wipe (kept by cookie name, never whole domains), a Home
    button, the widget's Zoom %, load errors in Recent incidents, and per-session usage on Reports.
  - **Full mode** on Android and the native Pi/Windows player. **Limited (framed)** on the web
    player, webOS and Tizen: a site that refuses framing stays blank, and the allowlist and storage
    wipe cannot be enforced. BrightSign full mode is opt-in (`"kiosk_toplevel": true`) and off by
    default. The dashboard shows which mode each screen has.
  - Screen capture, live view and remote input are blocked during a session, so an operator cannot
    watch or type into a visitor's form.
- **Android reports its SoC temperature** (`telemetry.temperature_c`) for the Temperature card (#475,
  @visimpres-glitch).
- **Sales (Platform → Billing):** any sale can be edited, and one that is not running can be deleted
  (#480). A change to what is charged creates a new Stripe coupon before the old one goes.

### Fixed

- **Android (#478):** three quick BACK presses opened the exit dialog without the PIN (#471);
  `cpu_usage` reported JVM heap use, not CPU load (#474); stills were decoded below the size they are
  shown at, and portrait mounts decoded against the landscape screen box, so portrait images were very
  soft (#476, #477).
- **A login-locked account looked exactly like a wrong password**, even with the correct one (#472).
  The server console now says the account is locked (#479).
- **Cloudflare cache poisoning (#482).** A request asking for markdown could get the markdown
  rendition cached at the page's URL. Each URL now has one answer.
- **Native Pi installer (#489).** Installing the native player after the browser kiosk left the screen
  to the kiosk: no player after reboot, and `Could not set DRM mode … Permission denied`. The installer
  now picks Lite or Desktop by whether a desktop boots (not by which packages are installed), removes
  the kiosk's launchers, and takes `--native-mode lite|desktop`. In desktop mode the player writes
  `~/.local/state/screentinker-pi/player.log`. The Raspberry Pi guide now covers Lite with the native
  player.

### Known issues

- **Native Pi player on Lite:** a playlist can stop rotating on a website or HTML widget item (#487).

## 2.3.2

A hotfix for 2.3.1. No outside code contributions in this release.

### Fixed

- **The Edit button vanished from every widget card (#469).** #463's *Duplicate* made the card's action
  row Edit · Duplicate · History · Delete (~280 px), right-aligned inside a card that clips
  (`overflow: hidden`) and auto-fills down to 200 px. A right-aligned row that does not fit spills out
  of its LEFT edge, so the first button — Edit — was cut off; a 1500 px window put it at −23 px.
  Every widget type was affected. The row now wraps. A test pins it.
- **The native Raspberry Pi card said "Bookworm" (#470).** The `.deb` needs PySide6, packaged only
  from Debian 13 "trixie" on, so apt refuses it on Bookworm. The card now says Trixie or newer and
  points older Pi OS at the kiosk install.

## 2.3.1

A patch release: duplicating widgets, the player version on every Displays card, two web/Pi player
fixes from an outside contributor, and an ffmpeg probe that survives a slow first boot.

**@tizmagik** authored 2 of the 7 commits in this release — the offline-playback stall (#460) and the
missed same-version deploy (#461), both found on a real Raspberry Pi. Thanks also to **Bold Media
Group** for two thoroughly diagnosed reports (#466, #467), and to **カタカナ** (Discord) for the
Duplicate suggestion.

### Added

- **Duplicate a widget.** Every widget card has a *Duplicate* button: an independent copy with the same
  type and settings, opened straight in its editor, so three screens can show three menus without
  typing the first one in three times (`POST /api/widgets/:id/duplicate`). Suggested by **カタカナ**
  (Discord).
  - ⚠️ The copy stays in the original's workspace (its data sources and images belong there), takes
    the **live** config and never a pending draft (no way around approval), and a template widget is
    rebuilt through its template, so a revoked or no-longer-allowed template cannot be copied back to life.
- **Templates → Installed** shows how many widgets each template is behind ("In 2 widgets · use it
  again for another screen"), and the "created" message says a template can be used again — "Use…"
  always made a new, independent widget, but nothing said so.
- **The player app version on every Displays card, and which screens are behind (#467).** Each card
  shows the version its player reports; an Android player older than the APK this server serves is
  marked amber (`v1.9.6 ↓`, with the served version in its tooltip). The status filter gains an
  *App version* section — *Behind v2.3.0 (n)* and every version in use — so a straggler no longer
  needs opening each display or a database query. Requested by **Bold Media Group**.
  - Only Android players are marked: the served APK is the only update that applies to them, so a
    web, Tizen, BrightSign or native player's version is shown but never flagged. The list carries
    each device's `platform_family`, and `/api/version` reports `apk_version`, for that.
  - *Card details* chooses what a card shows (app version, battery, Wi-Fi, storage), per browser.
    A 0% battery that is not charging is treated as no battery and not shown — on a running,
    mains-powered panel it reads as a fault to staff and customers.

### Fixed

- **Web and Raspberry Pi players froze on a slide while offline (#460).** The offline proof-of-play
  queue lived inside `connect()`, so any advance with the socket down threw `ReferenceError` and the
  slide never moved again — even after the connection came back. Present since #299 (2026-08-29).
  Thanks to **@tizmagik**, who found it on a real Pi and fixed it.
  - Hardened: the queue is now created as the page loads, so a missing `offline-play-queue.js` only
    turns off offline reporting instead of stopping the whole player.
- **Players kept running old code after a same-version deploy (#461).** Each reconnect overwrote the
  code hash the page had loaded with, so the change was never noticed. Thanks to **@tizmagik**.
  - Hardened: the reload now waits a random 0–30 s, so a deploy does not reload the whole fleet in the
    same second as its reconnect burst.
- **ffmpeg reported "not found" after a slow boot, for the life of the process (#466).** The startup
  probe gave `ffmpeg -version` 5 s and cached ANY failure — so a NAS whose first boot after upgrading
  ran a 1.5M-row migration logged a present ffmpeg as "not found on PATH", and video thumbnails
  (including the backfill) stayed off until a restart. Now a missing binary (`ENOENT`), a broken one
  and a timeout are told apart; only definite answers are cached; a timeout is logged as one and
  re-checked on a backoff, and when a re-check finds the tools the thumbnail backfill runs again.
  The probe allows 15 s. Reported with the diagnosis by **Bold Media Group**.
- **CI:** the template-sandbox browser test waits up to 120 s for Chrome and retries once, after GitHub
  runners started timing out at 30 s (#464).

## 2.3.0 (2026-09-30)

A feature release: live data sources, a signed template library, native players for Raspberry Pi
and Windows, a Platform area for server administrators, limited-time sales, and a refreshed look —
plus a run of upload, support-session and proof-of-play fixes found in the field.

No outside code contributions in this release. Thanks to **Hadi** (Discord) for the report behind the
add-content folder fix and display reordering (#454).

### Added

**Live data sources, built in (#457).** REST API, Google Sheets, CSV, RSS/Atom and a manual table join
Calendar and Weather, on every workspace with no plugin or switch. One table engine turns any
row-shaped source into slide variables (`{{ds:slug.row1_price}}`), numeric aggregates, and — the one
to recommend — a **key column**, so `{{ds:menu.latte_price}}` keeps pointing at the right row after
the sheet is sorted.
- ⚠️ REST credentials are encrypted at rest, redacted on every read, back-filled into a test only for
  the origin they were saved with, and a custom API-key header never follows a redirect.
- ⚠️ An unshared Google Sheet answers **200 with a sign-in page**, not 401: any HTML answer is an
  explained error, never cached as data.
- `updated` means "the data last changed", so an unchanged sync no longer bumps every bound widget
  and defeats the players' render cache.
- A cross-org test proves the list, every per-id route, secret back-fill and a spoofed
  `X-Workspace-Id` stay inside the workspace.

**Community template library (#455).** Slide templates (fields bound to live data) and sandboxed code
templates, installed from a catalog whose index and packages are Ed25519-signed with a dedicated
catalog key, with a serial number and revocation; unsigned code templates stay off until a platform
admin allows them. Ships *UPTIME 3036*, an MIT game, as a code-template example.

**Native players for Raspberry Pi and Windows (#453).** One Python/Qt engine (PySide6 — LGPL, never
PyQt6) with OS backends, held to the Android player's shared test vectors. The Pi player is a `.deb`
(Pi OS Trixie), the Windows player an installer plus a LocalSystem helper service; both are served
by the operator's own server and self-update only on a sha256 match announced by that server.
⚠️ These packages are **not** built by the release workflow: a server offers them once they are
staged on it, and `/download/` says so when they are absent.

**Platform area for server administrators (#459).** The admin page's ten unrelated sections become a
Platform sidebar group — Overview, Users, Organizations, Plans & sales, Branding, System, Cleanup,
Plugins — each loading only its own data; `#/admin` redirects to the Overview.
- **Overview**: users, organizations, screens online, paying accounts and trials; activity and
  health (new sign-ups, inactive 30 days, accounts and organizations with no screens, screens
  offline 24h+, trials ending, unverified emails, storage, stale accounts); and *Needs your
  attention* items that expand into the specifics with a link to the page that fixes each.
- **Cleanup**: stale = a customer account, not paying, no trial, no paired screen, sharing nothing,
  with no activity (sign-in, sign-up, API-token use or dashboard action) for N days. Notice first —
  an email "deleted on <date> unless you sign in", recorded only if it was sent; signing in or any
  later activity voids it; delete takes only accounts whose notice ran out, re-checking each at every
  step. Uploads are removed from disk only when no other row references them. Audited.
- Users and Organizations search; Player debug finally linked from System; Settings no longer
  carries a second copy of the all-users table.

**Members → Whole organization (#459).** Org owners/admins and platform staff see everyone in the
organization across its workspaces (`GET /api/workspaces/:id/organization-members`); workspace
admins and other organizations are refused.

**Limited-time sales (#458).** Admin → Plans & sales: percent off, plans, monthly/yearly, how long the
discount lasts, start and end. ⚠️ Every sale is a Stripe coupon that **checkout attaches**, with
`redeem_by` at the sale's end, so the struck-through price is what is charged. Shown on the homepage
(banner + countdown on the server clock) and the Billing page (not to existing subscribers, whose
changes go through the Stripe portal). One rule everywhere: no checkout (self-hosted, or no Stripe)
means no sale anywhere.

**Hourly proof-of-play rollup (#451).** `play_logs` was 76% of a production database and still
growing. Plays are aggregated into UTC hourly buckets (45x smaller) so raw rows can later be pruned
without losing the record; raw retention is unchanged in this release.

### Changed

- **Sidebar grouped by job (#456)**: Devices, Publish, Create, Automate, Insights, Workspace (and
  Platform), collapsible, remembered per browser, translated into all ten languages; a collapsed
  group shows the badges of what it hides.
- **Release palette dashboard-wide (#459)**: gradient primary actions and active navigation, a
  gradient bar on cards and modals. ⚠️ A customised white-label colour replaces all of it; the
  server's default colour (`#3B82F6`) is not treated as a brand.
- **Homepage (#458)**: a release section for live data, templates and native players; comparison
  tables and the Yodeck/OptiSigns pages gain live-data and template rows (competitor tiers read off
  their pricing pages on 2026-09-30).
- **1 MiB upload chunks (#450)** instead of 5 MiB, so the progress bar moves every few seconds and a
  0.3 Mbps uplink can finish a chunk inside the 125 s proxy ceiling; chunk requests get their own
  rate-limit budget so fast links are not refused mid-file.

### Fixed

- **Add-content folders (#454)** had not worked since 2.2.0 (`childrenOf.get` on a function, error
  swallowed). The Displays → Playlist picker is now the same component as the Playlists one, with
  folders, search and scrolling for hundreds of items; displays can be reordered by dragging.
- **Proof-of-play (#452)**: the Android player reported `completed = true` on every advance, so a
  screen failing every item wrote a perfect run of successes. A fault now marks the item incomplete.
- **Support sessions (#448, #449)** could not upload or pair ("No plan found"), and an upload that
  transferred every byte then died at the `INSERT` on a foreign key, orphaning the file. Both fixed;
  support uploads belong to the workspace, not to an account.
- **Unclaimed devices (#447)** lost every live dashboard event (a null room), and
  `GET /api/subscription/me` threw for a session with no users row.

### Security

Found while security-testing the template library (#454); each predated it.
- `POST /api/status/import` skipped the read-only check, so a workspace viewer could create devices
  and playlists and overwrite branding including `custom_css`.
- A plugin zip was inflated in full before its size was checked (a 300 KB upload grew the process by
  ~600 MB). Inflation is now streamed and capped.
- Rate limiters keyed on the raw path while Express routes on the decoded one, so `%68tml` stepped
  around every limiter.
- The native player's playlist web view granted the microphone to any origin.

### Upgrade notes

- Migrations are additive and run on boot: template tables, `promotions`, `users.cleanup_warned_at`
  / `cleanup_delete_after`, and an index on `activity_log(user_id, created_at)`.
- Sales need a cloud-mode server with Stripe configured; stale-account notices need email.
- Stage the native Pi and Windows packages on the server separately if you want to offer them.

## 2.2.3 (2026-09-26)

### Added

**Agent Skills Discovery at `/.well-known/agent-skills/index.json`**, with two skill documents that
describe what this product actually does: operating a screen estate through the MCP server or the
REST API, and choosing hardware and getting a player onto it.

⚠️ **Each index entry carries a sha256 computed from the bytes the artifact route returns**, not a
digest stored beside the prose. A hand-maintained digest is wrong the first time anybody edits a
sentence — and to a verifying agent a mismatch reads as *tampering*, not as staleness.

⚠️ **A skill is read by something that will then act on it**, so a plausible instruction that does
not match the API is worse than no skill: the agent follows it, fails, and cannot tell that the
document was wrong rather than its own request. The test cross-checks every tool and command name a
skill mentions against the ones the server publishes.

**An ARD capability manifest at `/.well-known/ai-catalog.json`**, listing the MCP server, the OpenAPI
description, the skills index and the auth guide — each an entry an agent can actually fetch, served
with `Access-Control-Allow-Origin: *` because browser-side agents read it. `robots.txt` points at it
with an `Agentmap:` line.

**Still deliberately absent:** OAuth authorization-server metadata, an A2A agent card, WebMCP tools
and the agent-payment profiles. Each would mean publishing a document that names an endpoint or a
capability this instance does not have. The `/.well-known` 404 says what is published instead.

## 2.2.2 (2026-09-26)

### Added

**OAuth 2.0 Protected Resource Metadata at `/.well-known/oauth-protected-resource`** (RFC 9728).
ScreenTinker *is* a protected resource that takes bearer tokens, so this document is true and worth
publishing: the resource identifier, the scopes that exist, that credentials are presented in the
`Authorization` header, and where the prose lives.

⚠️ **`authorization_servers` is deliberately absent.** It is OPTIONAL in RFC 9728, and this resource
delegates to nothing — no `/authorize`, no `/token`, and sessions are signed with a symmetric secret
so there is no key a `jwks_uri` could publish. Naming an issuer would send a client into a
discovery-and-redirect dance ending at a 404, which is the wasted-retries failure `/auth.md` exists
to prevent. A reader that finds no authorization server is pointed at the documentation instead.

⚠️ **The advertised scopes and the mintable scopes are now one list** (`lib/api-scopes.js`).
Advertising a scope the minting code rejects is worse than advertising nothing: a client asks for it,
is refused, and cannot tell that the advertisement was wrong rather than its request.

**A `401` now carries `WWW-Authenticate` with `resource_metadata`** (RFC 9728 §5.1), from the API and
from the MCP endpoint, through one shared builder so the two cannot disagree. Without it, an agent
arriving with no credential can only probe blindly — the exact behaviour the auth guide is written to
stop.


**An MCP server card at `/.well-known/mcp/server-card.json`** (SEP-1649), so a client can learn what
this server is before connecting to it: `serverInfo`, `capabilities`, the Streamable HTTP endpoint,
and how to authenticate.

⚠️ **It is built from the same `identity()` the `initialize` handshake returns.** A card that
disagrees with the handshake is worse than no card — a client picks its endpoint, transport and auth
strategy from the card and only discovers the mismatch after connecting. The test asserts the route
uses the shared definition rather than restating the same fields by hand.

⚠️ **The card describes, it does not grant.** The endpoint still refuses everything without a token,
so the card says the credential is issued by a human and points at `/auth.md`.

**No OAuth or OIDC discovery metadata is published, deliberately.** ScreenTinker is not an
authorization server: it has no `/authorize`, no `/token`, and its sessions are signed with a
symmetric secret, so there is no public key a `jwks_uri` could serve. Publishing metadata naming
endpoints that do not exist would make a scanner pass and send real agents into a flow that cannot
complete — the precise failure `/auth.md` exists to prevent. ScreenTinker *consumes* OIDC discovery as
a relying party for per-organisation SSO; that is the opposite direction and does not make it a
provider.


**Every published page now names its Markdown twin in the document**, as
`<link rel="alternate" type="text/markdown">`, not only in the `Link` header.

⚠️ **This exists because a CDN defeats content negotiation.** The server has negotiated
`Accept: text/markdown` since 2.2.0 and sends `Vary: Accept` — but Cloudflare ignores `Vary` for
caching, for everything except `Accept-Encoding`. So one cached variant is served to every client: on
a cache HIT, a request asking for Markdown gets 87 KB of HTML with a `200`, while the same request
with a cache-buster gets the 18 KB Markdown from the origin. The cached body also carries whatever
`Link` header it was stored with, which can predate the feature entirely.

The in-document link is inside that cached body, so it survives, and it is what an HTML-parsing
client looks for anyway. It is the only half of the problem the application controls — **the other
half is a cache rule on the zone**, bypassing cache when `Accept` contains `text/markdown`.


**Agent registration discovery: `auth.md` is served from the service root.** The convention puts that
document at `/auth.md`; we published only `/.well-known/auth.md`, so anything following the standard
asked for `/auth.md` and got the app shell — 200, `text/html`, 21 KB — and concluded the instance did
not support it. Its H1 now names the document as well, because scanners identify it by heading as
well as by path.

This instance has no authorization server, so there is no OAuth protected-resource metadata to point
at and inventing some would be worse than publishing nothing. `/auth.md` is therefore self-contained:
who it is for, the single supported method (a bearer token in the `Authorization` header), where a
human provisions one, the credential format and lifetime, and — stated plainly — that there is **no
programmatic registration endpoint and none is planned**, so an agent stops and asks rather than
hunting for one.

**No A2A agent card is published, deliberately.** An agent card's `supportedInterfaces` is a promise
of a protocol endpoint: a client reads it and then speaks A2A JSON-RPC (`message/send`, `tasks/get`)
to the URL it names. ScreenTinker does not implement A2A, and pointing the card at `/mcp` would name
an endpoint that speaks a different protocol, so every call would fail after the client had committed
to it. A2A is for tasking an autonomous agent; ScreenTinker is a tool provider, which is what MCP is
for — the two are complementary by design. The 404 below says so.

⚠️ **An unknown `/.well-known/…` path now returns 404 instead of the app shell.** Everything under
that prefix is machine-read, and a 200 with HTML is indistinguishable from a malformed document;
"this instance does not do OAuth" is a useful answer that only a 404 conveys. ⚠️ The body lists what
*is* published, **derived from the registered routes** — the first version hand-listed two documents
and was wrong within the day, once two more were added, and a 404 that misdescribes the server is
worse than a bare one because it is what a client reads when it is already lost. ⚠️ The guard sits
**below** the static middleware on purpose: above it, it would have swallowed
`/.well-known/acme-challenge/…` and broken certbot's webroot renewal — silently, with the certificate
expiring sixty days later.

### Fixed

**The pre-upgrade database backup could never finish on a busy instance.** `upgrade.sh` used the
sqlite3 shell's `.backup`, which copies every page in a single step while holding a read lock — so
one write from the running server aborts it and it starts again at page one. On a 1.4 GB database
with 33 displays heartbeating it ran at 94% CPU for over eight minutes with the destination frozen at
1227 MB, printing nothing. ⚠️ **It fails by load, not by size**, so it passes every quiet-hour
rehearsal: the nightly backup of that same database at 03:00 finishes in about 80 seconds, while the
upgrade you run at lunchtime does not finish at all. And because there is no error and no progress,
the obvious response is to kill it and skip the backup — losing the only way back, at exactly the
moment you are about to need it.

It uses `VACUUM INTO` now, which writes a fresh database from one read transaction and completes on a
busy WAL database; the same 1.4 GB production database took under a minute. Older sqlite (before
3.27) still falls back to `.backup`, chosen by **comparing the version** rather than by catching the
failure — the first draft fell back on any error and announced "VACUUM INTO unavailable (sqlite3
3.45.1)" when the real fault was an unreadable source file.

⚠️ **The copy is compacted, so it is smaller than the source** (1405 MB → 1004 MB on that run). That
is a complete database, not a truncated one. The upgrade now runs `PRAGMA integrity_check` on it and
refuses to go any further if it does not answer `ok`, because an unverified backup is not a way back.

`backup.sh` still uses `.backup` for the nightlies and has the same exposure.

## 2.2.1 (2026-09-26)

### Fixed

**A playlist answer carried the playlist twice.** `get_playlist` and `publish_playlist` returned the
raw row: `items` with every storage column, plus `published_snapshot` and `published_structure`, which
are serialised copies of the same playlist. Measured on a one-item playlist, that is 2,397 bytes to say
something worth about fifty — and both duplicates grow with the item count, so the bigger the playlist
the worse it gets. ⚠️ The real cost is not the bytes: a model that reads the snapshot is reading the
**last published** version while being asked about the draft, which is the one distinction the tool
instructions go out of their way to explain. Those tools, and the three that create content or add an
item, now answer with what a screen would play rather than with a database row.

**An MCP tool could hand a model a screen's settings PIN.** `rename_display` had no output shape, so it
answered with the raw device row — eighty columns, including a live `settings_pin`. That is the number
2.2.0 made load-bearing: it is what the Esc-unpair gate on the web player now demands. So an agent that
renamed a screen was handed the PIN that unpairs it, in its context, its transcript, and whatever logs
either. `claim_secret` and `trigger_clear_all_token` went the same way on a device that has them.

⚠️ **The fix is not a shape for that tool.** `get_display` already strips secrets and has a test saying
so, and that guard covered one tool out of twenty-one — the next tool added without a shape reopens the
hole. Redaction now runs on every tool result at the one point where results are serialised, and what
counts as a credential is the same definition mesh replication uses to decide what never leaves for a
replica, in `lib/secret-names.js`. The test cross-reads replication's own blocklist and fails if
anything on it would reach a model, which is how `pairing_code` and `enrol_key` were caught: both are
credentials, neither has a name that looks like one.

**The MCP media-library tool returned items with no name, and its search never matched anything.**
`list_content` projected `name`, `type` and `duration`; a content row has `filename`, `mime_type` and
`duration_sec` and has never had the other three. So every item came back as a bare id, and `search` —
filtering on the same absent field — returned an empty list for every query. ⚠️ Neither answer is an
error and both are well-formed, so an agent asked to put something on a screen reports that the media
library is empty, or that its files have no names, and is believed. Found while recording a demo
against a seeded instance, which is the only reason anybody looked at the payload rather than the
status code. The projection is now asserted against the schema, so renaming the column fails the test
instead of quietly emptying the tool again.

## 2.2.0 (2026-09-26)

Contributed by [@awatterott](https://github.com/awatterott) of
[Watterott electronic](https://www.watterott.com), who runs ScreenTinker on large LED video walls in
production and supplied the Colorlight/EDID configuration behind the new LED wall guide, the
certified-hardware entry and the photograph on it — and who reported the camera-permission prompt on
the pairing screen that is fixed below.

⚠️ **The APK does not ship with a server upgrade.** As always, staging the Android build is a separate
step. The Vega `.vpkg` for the 2026 Fire TV sticks is likewise built and installed separately; see
`docs/vega-player.md`.

⚠️ **Two-way Talk will not appear on any screen until its player is updated.** The capability used to
be declared from a probe the player ran at startup, and that probe is gone (see below). The dashboard
now offers 2-way whenever the screen supports Talk at all, and a screen with no microphone reports
back and says so — but a player from before this release still declares the old capability set.

### Added

**ScreenTinker speaks the Model Context Protocol.** Every instance, hosted or self-hosted, now serves
an MCP server at `/mcp`. Point Claude — or any MCP client — at it with the same
`Authorization: Bearer st_...` the REST API takes, and ask for things in plain English: which screens
are offline, put this video on the lobby TV, did the autumn campaign actually run. No other digital
signage CMS does this.

⚠️ **It is a client of our own public API, not a second way into the database.** Every tool call is an
HTTP request back into the same API you could call with `curl`, carrying the caller's token — so
workspace isolation, the scope gate, the replica proxy and the rate limits apply to an agent exactly
as they apply to a script. There is no second copy of the permission model to drift out of step with
the first.

Twenty-one tools, chosen rather than generated: the spec has 133 operations and a model gets
measurably worse at picking the right one as the list grows. ⚠️ **The list is filtered by the token's
scope** — a read-only token is never shown that a write tool exists, so an agent holding one does not
spend its turns discovering what it may not do.

**The site now tells automated visitors what it is.** `robots.txt` carries Content Signals
(`search=yes, ai-input=yes, ai-train=yes` — this is documentation for an open-source project, and
being quoted is the point), and every published page has a Markdown rendition: send
`Accept: text/markdown`, or append `.md` to the path. There is an RFC 9727 API catalogue at
`/.well-known/api-catalog`, an authentication guide at `/.well-known/auth.md`, and `Link` headers
pointing at all of it.

⚠️ The auth guide's most useful sentence is the one saying an agent **cannot** obtain a token — a human
creates one in the dashboard. Without it, a capable agent burns its retries hunting for a registration
endpoint that does not exist and reads every 401 as "my token is wrong".

**A downloads page, and a guide for every platform.** `/download` lists every player *this instance*
can hand out, built from the artifacts it actually has — and says plainly when it has none rather than
offering a link to nothing. Four platforms that had a name on the homepage and nowhere to click now
have guides: Windows, ChromeOS, LG webOS and BrightSign. E-paper/ESP32 and LED video walls have them
too, taking the platform count to eleven.

⚠️ **The guides no longer link a GitHub release for a player.** The BrightSign archive has the server
URL stamped into its bytes when it is built, so a release asset points a freshly imaged player at
screentinker.com — which presents as a pairing bug rather than a packaging one, and is expensive to
diagnose because every individual step looks correct. `/download/autorun.zip` is built for the
instance serving it.

**Alert email carries an unsubscribe link**, with RFC 8058 headers over SMTP so the mail client's own
button works. ⚠️ A GET never unsubscribes anyone: mail scanners and link-safety services fetch every
link in a message with no human involved, and wiring the change to GET would silence accounts nobody
touched. The link opens a page with a button; the button does the work.

There is also a platform-admin endpoint to turn a customer's alert email off, which writes an
`activity_log` row. That row is the point: a hand-written database UPDATE leaves nothing behind, so
months later nothing distinguishes "the customer asked us to stop" from "the alert service is broken
and nobody noticed a display go dark".

**The marketing site says what the product actually does now.** The homepage had drifted behind the
software: it advertised nine platforms while eleven shipped, and its comparison table quoted our own
price as the monthly figure times twelve — understating our own annual plan by $199 against
competitors whose numbers had also moved. Prices are re-checked against each vendor's public page and
dated. Eight features that shipped and were never mentioned anywhere a customer would look — display
power schedules, group sync, node mesh, scale-out replicas, SSO, two-factor authentication,
consent-gated support access and portrait-native panels — now appear on it.

**E-paper and ESP32 signs, documented at last.** The embedded renderer has been in the product for a
while and was never mentioned anywhere a customer would look. The server resolves the playlist item,
dithers it to the colours the panel actually has, packs it into the controller's byte layout, and
tells the board how long to deep sleep — so a battery-powered sign runs with no browser on the device.
Ten panel presets, and two dithering algorithms that are not interchangeable.

**LED video walls**, contributed from a production install. The LED processor hands the wall's native
resolution to the player over EDID, so a 2808×648 wall arrives as an ordinary display and needs no
LED-wall feature at all. ⚠️ Streaming sticks cannot drive one — they only output standard resolutions
— so use a Raspberry Pi or a small x86 PC.

**Apple TV is documented as not supported**, with the reasoning, because people ask. tvOS ships no web
view and an app may not carry its own engine, so the player cannot run there; a native port could not
show widgets, HTML bundles, web pages or YouTube; and unattended operation needs MDM Single App Mode,
without which an Apple TV sleeps and does not relaunch after a power cut.

**Vega OS player for Fire TV Stick 4K Select and Fire TV Stick HD (2026).** Those sticks are not
Android. The APK does not install. `vega/` is an installed WebView shell that loads the same
`/player` page as a browser, so playlists, zones, widgets, YouTube, HLS, schedules and the
dashboard's volume controls are the web player's, not a second implementation. The shell reports
platform `vega` and the Amazon model code (`AFTCA002`, `AFTCL001`). A WebView data clear does not
mint a new display: the shell keeps the pairing in `/data` and the page adopts it, and an unpair
or `?reset=` clears that copy.

It does not claim Android's powers, because the OS does not have them: no device-owner kiosk, no
reboot, no display-power API, no RTSP, no package install, no self-update of the `.vpkg`. The shell
does ask LCM for a permanent lifespan, which is the policy Vega logs as the screensaver being
disabled. That is not a wake lock: the panel can still be forced off. Group sync does not warm a
second video decoder: on an AFTCA002 that is a CMA claim (about 236 MB of decoder DMA), not a
RAM claim. Image→image transitions run. A video boundary hard-cuts: drawing a `<video>` into a
canvas SIGTRAPs in Vega's compositor, on a stack that has also fired with tens of megabytes of
CMA still free. The 960px capture cap stays as mitigation for the run that did drain that pool.
The certified-hardware entries stay **not supported**. See
[`docs/vega-player.md`](docs/vega-player.md).

**Device-side REST — a screen can now make an HTTP request on its own network.** Signage sits on the
customer's LAN next to the things worth asking: a PLC, a door sensor, a local Home Assistant. The
ScreenTinker server is frequently in another country and has no route to that `192.168.x.x`, so the
request runs on the **panel** and nothing is proxied. Up to 64 KiB of the answer comes back, with a
`truncated` flag, for the dashboard to show.

⚠️ **The scheme allowlist is the whole security boundary, and it is not the one people expect.** The
operator sending this already holds a `full` token and can already run `shell` on a device-owner
panel, so reaching a LAN host is not an escalation — it is the request. What is refused is a change
of *kind*: `file://` and `content://` would turn "fetch a URL and return 64 KiB" into "read a file
off this device and return 64 KiB", and on Android `content://` reads through content providers,
which is precisely how one app's private data is exposed to another. Cloud metadata addresses go
too — link-local only exists when DHCP has failed, so nothing there is a real signage target — and a
hostname that *resolves* to one is caught by re-checking every resolved address and then **pinning**
it into the connection, so the address approved is the address connected to. Redirects are not
followed, because a 302 is a second target the guard never saw.

⚠️ **It is deliberately not a mesh command.** A hub cannot send it to a peer's screens. The mesh
consent sentence is "Reboot, reload, change settings on screens", and making someone else's panel
issue arbitrary requests from inside their LAN is not a setting — it is using their screen as a
foothold on a network the hub cannot otherwise reach. No wording fixes that; a consent line honest
enough to cover it is one nobody would tick.

The 64 KiB limit is a **read** limit, not a Content-Length check: a broken or hostile endpoint can
declare 10 bytes and send gigabytes, and a panel must spend 64 KiB on that rather than an OOM in the
middle of playback. The request runs on a worker thread, so an unreachable target blocks nothing.
Every request answers — a refusal, a timeout and a 500 are all results, and silence would be
indistinguishable from a command that never arrived.

Android only for now; `net.http_request` is in no baseline, so a fielded player is refused the
command rather than sent something it would drop.

**Saved endpoints — the same request, on the panel's own clock.** A one-shot `http_request` needs
someone holding the dashboard open. A saved endpoint does not: it is a named definition attached to
one screen or to a group, synced down with the playlist payload, and **run by the panel** — on an
interval, or when the screen wakes, sleeps or sends a heartbeat. The panel keeps the definitions
across a reboot, so a screen that restarts at 03:00 with the WAN still down goes on polling its PLC.

⚠️ **A device's endpoints are the UNION of its own and its group's, not an override** — and that is
the opposite of how display-power schedules resolve, deliberately. A power window answers one
question ("is this screen lit"), so exactly one row can win. A list of endpoints is not one answer:
picking a winner would silently stop work an operator configured. The one thing that does override
is a **name** — a device-level "PLC state" replaces the group's "PLC state", so a single panel can
be pointed at a different address without being taken out of its group.

⚠️ **Header values are encrypted at rest and never returned.** `GET` shows header *names* so an
operator can see what is configured, and a blank value on save **keeps** the stored one — otherwise
a form that cannot display the API key would erase it every time anyone edited the URL.

The minimum interval is 30 seconds. This runs on a panel whose day job is playing video, against a
target that is often a small embedded controller, and a one-second poll is how a screen stutters and
a PLC gets hammered — with neither symptom pointing back here. "Run it now" from the dashboard goes
through the same `http_request` path as everything else, so testing an endpoint exercises the code
that will run it on a timer.

**A screen can now answer the LAN as well as call it.** The panel serves `GET /api/status` and
`POST /api/command` on its own network, so a Crestron or AMX processor in the same rack can turn the
sign on with the projector, blank it when the room empties, or hand it the room's volume. Until now
an integrator's only option was to drive the dashboard, which means a browser, a login and a WAN path
— three things a room control system does not have and will not be given.

⚠️ **Off by default, and its own switch.** It shares the trigger HTTP port because it is the same
door on the same socket, but it is not the same permission: `accept_http` lets a LAN host put an
overlay on a screen, this lets a LAN host change what a screen is doing. Enabling one does not enable
the other, they hold separate secrets, and each path on the socket is refused unless its own flag is
set. One flag for both would have handed remote control to every site that only wanted an emergency
overlay, and the two get switched on months apart by different people.

⚠️ **Enabling it opens a listening TCP port on the customer's network**, with no TLS (the gear calling
it frequently has none — AMX NetLinx has no TLS anywhere in the language) and a secret that crosses
the segment in cleartext. Turn it on for one screen, on a network you control, on its own VLAN. It is
not a fleet-wide setting, and `docs/device-rest-design.md` says so at more length.

⚠️ **What a LAN caller may ask for is a much smaller set than what a `full` token can send**:
`refresh`, `screen_on`, `screen_off`, `set_volume`, `set_brightness`, `set_system_brightness`. Not
`shell`, `install_apk`, `update`, `set_server_url`, `launch`, `kiosk_unlock` — and not `http_request`,
which would make every panel a request relay whose audit trail names the screen instead of the caller.
`reboot` is out for a different reason: everything on the list is undone by sending its opposite and a
reboot is not, so a stuck automation would be a fleet on the floor. The reasoning is about who holds
the credential, not what the panel can do — this one gets typed into a Crestron program and left in a
building for a decade.

The reply is written and the socket closed **before** the command runs, because `screen_off` blanks
the panel and `refresh` tears down the WebView: answering a control system with a dropped connection
on a command that worked makes it retry, and one operator action becomes four.

**The playlist content picker now navigates folders as a tree.** A bar above the list shows where
you are and what is inside it — `All › WESTERN AUSTRALIA › HOSTS` — and slides sideways rather than
growing the window. Picking a folder shows everything beneath it, not only the files sitting
directly in it.

⚠️ The first version of this filter was a flat list, and on a real library that is worse than it
sounds. One customer has 39 folders, 30 of them nested five levels deep: the flat version offered
all 39 at once, showed a parent and its own child side by side as if they were unrelated, and
reported "100" for a folder that actually holds 204 files once its children are counted. The same
library now opens on four choices instead of thirty-nine.

The dropdown stays for jumping straight to a folder you can already name, now indented to show the
same structure. Both controls read and write one piece of state, so they cannot disagree on screen.

**Reports returned an empty result for a valid date range.** All three report endpoints built the end
of the window as `new Date(end + 'T23:59:59')`, which assumes a bare `YYYY-MM-DD`. Hand them a full ISO
timestamp — what a client library, a script or an AI agent naturally sends — and the concatenation
produced an Invalid Date, `NaN`, and a query matching nothing. ⚠️ The endpoint then answered **200 with
an empty list**. Not an error: "nothing played", which is plausible enough that nobody questions it.
Found by asking the new MCP server for a week of uptime and being told, convincingly, that every screen
had been dark.

⚠️ **And the two ends of a range were in different time zones.** A bare date parses as UTC midnight
while `T23:59:59` without an offset parses as *local*, so the window was skewed by the server's UTC
offset. Invisible on our own infrastructure, which runs UTC — and five hours wrong on a self-hosted
instance in Chicago, on every report it has ever produced.

**The player asked for camera permission on top of the pairing code.** `register()` runs before a
screen is paired and probed for a microphone, so on a fresh Raspberry Pi kiosk the browser's
permission dialog appeared over the pairing code — the first screen a new customer ever sees, and a
dialog there reads as "this thing wants my camera". The probe is gone. Two-way Talk now proves the
microphone by *using* it: the player asks when the operator clicks the button, which is the one moment
a dialog is expected, and a screen with no microphone falls back to a one-way session and says so
instead of going quietly one-way.

**Approved community hardware reports never appeared on any container.** `certified-hardware.json` is
read from the repository root at runtime and was never copied into the Docker image. The route catches
the resulting error and serves the committed static page, which looks entirely correct — so the
failure was invisible, and what it silently dropped was every approved submission, which is merged in
at render time. The approve link worked, the row was marked approved, and the report never showed up.
⚠️ This was the third file to go missing from the image this way, so it is now a test: every
repository-root path the server resolves at runtime must appear in the Dockerfile.

**`/scripts` served the whole directory.** It published `reset-admin.js`, `mint-billing-token.js`,
`support-keygen.js`, `upgrade.sh` and `backup.sh` to anonymous callers. Nothing secret — the repository
is public — but that directory is where a self-hoster's own script lands, and the next person to drop
a restore script with a connection string beside them would have published it without touching a
route. It is an allowlist now. ⚠️ Which immediately needed widening: a deployment bind-mounts four
BrightSign provisioning payloads into that same directory, and narrowing it without them would have
404'd every BrightSign install — silently, because a missing archive gets the SPA fallback with a 200
and a player writes that to its storage root as its autorun.

**A 93 MB zip was served as `text/plain`.** The bytes arrived intact, which is why it passed every
check; what it did was tell every proxy and CDN in front of the instance that a zip was text they
could transform. The type comes from the extension now, and `.sh`/`.bat` deliberately stay text so
they can be read in a browser before being run.

**The pricing page ignored its own database.** The Enterprise/Custom card is a row in the `plans`
table, and the page displayed a hardcoded title regardless — so the database said "Custom", the page
said "Enterprise / Custom", and renaming the plan changed nothing. ⚠️ The exclusion that keeps that row
out of the main grid also needed two conditions rather than one: the schema seeds it *priced*, so a
shape test alone would have shown two enterprise cards on every fresh self-hosted install.

**"Most Popular" had quietly moved.** The badge was positional — correct when there were four plans —
and two were added, so it drifted onto Starter and stayed there for months. Nobody decided that. It is
pinned to a named plan now, and the test asserts which one.

### Fixed

**A widget first in a cached playlist bricked the player at boot.** Second time a temporal dead zone
has done this. The boot render ran before `playbackOrder` and its two companions were initialised, so
a playlist whose first item was a widget threw on every start — and because the playlist is cached,
rebooting could not clear it. The declarations are hoisted above the boot path now, and the boot
render is wrapped: a cached playlist that cannot render logs why, drops the cache and carries on to
connect, rather than taking the screen down with it. A test asserts the placement, not just the
behaviour, because the behaviour is correct right up until someone moves a `const`.

**Esc on the web player was a public unpair button.** It asked `confirm('Reset player and return to
setup?')` and, on OK, wiped the display's identity and reloaded — so anyone who could reach a
keyboard on a kiosk could unpair the screen. The operator's first sign of it was a sign showing a
pairing code. A `confirm()` dialog is not a permission check: it establishes only that somebody meant
to press the button, which is precisely what was wrong.

Esc now asks for the **settings PIN the dashboard already provisions for that screen** — the same
number the Android player's hidden menu uses, reused rather than reinvented so an operator has one
PIN per screen and rotating it in one place rotates it everywhere. A correct PIN unpairs; a wrong,
empty or cancelled one does nothing at all and leaves the screen playing.

⚠️ **A screen with no PIN cannot be unpaired at the panel, and Esc does nothing visible** — not even
an explanation, because the status overlay is full-screen and telling the room "unpair from the
dashboard" would blank a running sign for anyone who leaned on the key. Unpair that screen from the
dashboard. Any weaker fallback would restore the old behaviour for exactly the screens least likely
to have anyone watching them.

⚠️ **The PIN prompt closes itself after 30 seconds.** Without that, someone who presses Esc and walks
away leaves a PIN box covering a running sign until the next reload — which turns "Esc is harmless"
into "Esc blanks the screen", the same class of problem as the reset it replaces. Playback is never
paused while it is up.

On a correct PIN the player tells the server it is unpaired **while it still holds the token that
proves it may**, then clears its identity, the playlist and layout caches, the trigger config and
cache, `st_install_id`, the BrightSign registry, and `?k=` from the URL. Server-side the screen goes
back to unpaired and its fingerprint rows are dropped, so the next registration is a genuinely new
display instead of being reclaimed onto the row that was just released — **the row itself survives**,
because assignments, play history and telemetry hang off it and a screen that vanished because
somebody pressed a key would be worse than one left needing attention.

⚠️ `st_install_id` is the load-bearing part of that list: it salts the fingerprint the server matches
on, and leaving it means the next register is reclaimed onto the old row and the whole unpair was
theatre. That is why the decision and the key list now live in `lib/unpair-gate.js` with tests, rather
than inline in a keydown handler reachable only through a real browser and a real PIN.

⚠️ **A replica cannot relay this event.** Every other player event reports something and a primary may
believe a peer relaying it; this one changes a screen's pairing state, and a replica holding a scoped
write grant should not gain "unpair any screen in these workspaces" as a side effect of gaining
"relay what these screens report". On a replica-attached screen the local wipe still happens and the
player says on its console that the server was never told.

The web player also now stores the settings PIN it is sent and listens for `device:settings-pin`, so a
rotation from the dashboard reaches the screen the gate depends on. ⚠️ It is only adopted when the
field is actually present — some register paths omit it, and there is no "remove the PIN" feature, so
absent means "this sender did not include it" and an unconditional assignment would erase a
known-good PIN on the next reconnect.

**The dashboard now notices its own updates.** The "a new version is available, reload?" prompt was
driven by a hash of a hardcoded list of twenty files — and the playlist view, everything under
`js/lib/`, and all ten translation files were not on it. A fix shipped to any of those reached no
open dashboard at all: nothing prompted a reload, so an operator sitting on the page saw no change
and reasonably concluded it had not been fixed. Every view added since that list was written
inherited the same hole, silently, because nothing about adding a view tells you to edit an array
in the server.

There is no list any more — it walks what is actually served, so a new file is covered the day it
is added. It reads file metadata rather than contents, which keeps the work off the event loop that
answers every screen's heartbeat.

**`refresh` was implemented on the panel and impossible to send.** `MainActivity` has handled it for a
long time — it reconnects the socket, so the screen re-fetches its playlist — and nothing anywhere on
the server could ask for it. It is now in `ALLOWED_COMMANDS`, so "the sign is stale, kick it" works
from the dashboard, the API and the new LAN door. Found by the test that holds the LAN door's command
list to the panel's: the door wanted `refresh`, and the subset check failed because the *server* was
missing it.

**A new secret column would have replicated to every replica.** `lib/mesh/replication.js` copies
"every column except", which is the right shape for a faithful copy and the wrong shape for a schema
that grows — it ships a secret added later by default. The local API secret was exactly that column.
Caught by the guard that exists for it (`test_replication_blocklist_covers_every_secret_column`),
which walks `PRAGMA table_info` for every replicated table and fails on any column whose name looks
like a credential and is not listed. The flag replicates and the secret does not: a replica showing
"the control door is open on this screen" is the truth an operator needs, while a replica holding the
key multiplies the number of places one compromise is enough.

**A new device column reached no player.** The device SELECT that feeds every playlist payload is an
explicit column list, and the two new columns were not in it — so the feature was written, tested at
the route, and dead on the wire. This is the third time that exact list has done it (#325's
background colour, then `workspace_id`), and the reason it was caught this time is that the test
asserts on what a real registered device receives over its socket rather than on what the JavaScript
says it sends.

## 2.1.6 (2026-09-23)

Contributed by [@awatterott](https://github.com/awatterott), who reported the Raspberry Pi
cursor-hiding regression on #409 and supplied the labwc configuration that fixes it (#412).

⚠️ **No new player binary ships with this release.** The display power schedules below need one, so
they will report as unsupported on every screen until an APK matching this version is staged. The
server refuses to send a schedule to a player that has not declared it can honour one, so nothing
goes dark unexpectedly in the meantime.

### Added

**Uploads are now resumable, and no longer all-or-nothing.** A large file, or a slow or distant
connection, could fail at a fixed wall that had nothing to do with the file: a single-request upload
has to finish inside the shortest timeout between the browser and the server, which behind a CDN is
about two minutes and does **not** scale with size. Measured on production: one customer failed
seven times at 125.008–125.012 seconds while his 65 successful uploads in the same session peaked at
114.2s — he was living inside a ten-second margin and had no way to know.

Selecting several files made failure certain rather than likely, because the dashboard sent them as
one request: the bytes scaled with the selection and the two minutes did not. The symptom he
reported was *"it stays on 1%"*, which is exactly what an aggregate progress bar does while it
measures half a gigabyte that will never arrive.

Files now upload one at a time, in 5 MiB chunks, each with its own budget — so a dropped connection
costs one chunk instead of a gigabyte, and file size stops being a gamble. **Progress survives a
reload:** close the tab at 340 MB of 500 MB, come back, and you are offered the rest. The offset is
always read from the bytes on the server, never from a counter the browser keeps, because the moment
that matters is after a crash — exactly when a local counter would be wrong.

Two things fall out of it. A workspace near its storage limit is now told **before** uploading
rather than after, because a session declares its size up front — previously someone at 19.9 GB of a
20 GB plan could upload 500 MB and simply end up over. And abandoned uploads are collected on a
daily sweep that works from session rows, never from a file glob, so an upload still in progress can
never be swept out from under the person making it.

The single-request endpoint remains for API tokens, the agency portal and small files.

**Display power schedules — blank the screen on a weekly clock.** Signage runs in shops that close,
and a backlight has a finite number of hours in it. You can now set "off 22:00–06:00, Mon–Fri" on a
screen or a whole group, with a screen's own schedule overriding its group's exactly as playlists
and content schedules already do.

⚠️ **This blanks the panel; it does not switch the device off**, and that is a deliberate limit
rather than a missing feature. A device that is off cannot be told to come back on, so a schedule
that could power one down would be a schedule that strands screens — recovering one means someone
walking to it. Throughout a scheduled-off window the player keeps running: playlists sync, downloads
continue, OTA still happens, and `screen on` from the dashboard wakes it instantly.

The windows are evaluated **on the player**, against its own timezone, from a copy it holds on disk.
A screen therefore sleeps and wakes on time with the network down, and a panel that reboots at 02:00
comes back dark and stays dark until its window ends. The evaluator is pinned across languages by
`shared/power-window-vectors.json`, the same discipline the per-item scheduler uses — including the
DST cases, where an hour is skipped in spring and lived twice in autumn.

⚠️ It **fails to ON**, the opposite of the content scheduler beside it. An unknown timezone, a
malformed time or a corrupt row leaves the screen lit, because a screen that is dark for a reason
nobody can find is indistinguishable from dead hardware — the one failure an operator cannot
diagnose without driving to it. Every heartbeat reports `display_power: on | scheduled_off`, so a
deliberately dark screen is visibly different from a broken one.

Waking a screen by hand during a window is honoured until that window **ends**, then the schedule
resumes on its own — neither a permanent override (where the operator silently loses the schedule)
nor no override at all (where the panel goes dark again while they are standing in front of it).

Set it on a screen from its Controls tab, or on a whole group from the **Screen off** button on the
group row. The group editor says how many members cannot honour a schedule and how many override it
with their own — neither is visible from a group row otherwise. A screen that sits in two groups
that both schedule its power gets a warning naming which one is actually in force, because the
resolver's tie-break (lowest group id) is stable and documented but invisible, and the only symptom
would be a screen going dark at the wrong time with both group pages looking correct.

⚠️ On a **device** page an unsupported panel cannot be given a schedule at all, rather than being
allowed to save one the server will refuse to send. A group still can, because a group is a mixed
bag by nature and refusing the write because of its weakest member would be worse than naming them.

Android today. Other players accept and store the schedule and report it as unsupported rather than
swallowing it; they do not declare the new `display.power_schedule` capability, and the server will
not send a schedule to a panel that has not. That gate is deliberately separate from `display.power`:
a panel that can be told to sleep is not necessarily one that can be trusted to sleep unattended and
wake itself again — which is why no fielded player receives one, since the capability is in no
baseline.

### Fixed

**Three more places showed only the first 100 files.** The same cap behind the playlist-picker bug
was also truncating the **schedule editor's** content picker, a device's **standby content**
dropdown and the **zone assignment** modal — each one quietly offering an operator the newest
hundred files and nothing else. All three now page the whole library, and a guard keeps any future
view from fetching "everything" through an endpoint that returns a hundred.

**The playlist content picker only ever showed 100 items.** Adding content to a playlist listed the
first 100 files in the workspace and nothing else — newest first, so the ones missing were the
oldest, which in a library built up over time are exactly the ones already sorted into folders. A
customer with 211 files could see a video in his library, open the picker, and not find it. He
reported it as *"it won't give me the option to choose uploaded content from a different folder"*,
which is the only conclusion the behaviour supports. It was never about folders: `GET /api/content`
defaults to `LIMIT 100` and the picker asked for everything without paging.

The picker now pages until the server stops giving more, and **has a folder filter** — with 12
folders and 211 files a flat list is hard to use even when it is complete, and folders are how that
operator had organised the library in the first place. The rendered list is capped separately and
says how many more matched, because the fix for a silently truncated list is not a differently
silent one.

⚠️ This affected **every workspace over 100 items**, on every playlist, for as long as the limit has
existed. It surfaced now because one customer uploaded 211 files in six hours.

**Raspberry Pi: the mouse pointer now actually hides on a stock Pi OS image.** The cursor-hiding
added in 2.1.5 (#409) refused to touch an existing `~/.config/labwc/rc.xml`, on the reasoning that
it would hold the owner's own keybindings. Pi OS ships one — a stub rooted at `<openbox_config/>`,
which labwc will not read keybindings from at all ([labwc#3190]) — so on the images this feature
exists for, the safe-looking branch was the only branch, and it did nothing but print a warning.
The installer now replaces that stub (keeping a `.screentinker-bak`), merges into a real
`<labwc_config>` instead of overwriting it the way the wayfire path already did, and runs
`labwc --reconfigure` so the binding applies without waiting for a reboot. Reported by
[@awatterott](https://github.com/awatterott) on #409.

[labwc#3190]: https://github.com/labwc/labwc/discussions/3190

## 2.1.5 (2026-09-22)

### Added

**A failed payment is now something the product tells you about, and handles.** Until now a
declined card wrote a status nobody read: no email, no notice in the dashboard, no change in
access. The only thing that ever actually happened was the account dropping to Free whenever
Stripe eventually gave up, with no explanation. Now the first failure sends one email — a card
usually fails because it expired, and being told is the whole remedy — and puts a banner in the
dashboard. Nothing changes for seven days, because Stripe is still retrying and taking something
away from a customer who is not at fault would only have to be undone. After that the account
moves to the Free plan and a second email says so plainly: nothing has been deleted, the content
and playlists are untouched, and a working card restores everything at once. Paying again at any
point clears the whole episode, including the record of which emails were sent, so a lapse next
year is announced rather than silently swallowed.

⚠️ **No screen is ever blanked by any of this.** Screens beyond the Free limit stop, exactly as
they already do when a trial ends — a shopfront going dark over a card problem would be a far
worse outcome than a month of unpaid Pro, and it is the customer's own audience who would see it.

**The billing state is now reconciled against Stripe daily.** Webhook delivery is not a guarantee —
this instance lost every subscription event for months because the endpoint was never subscribed
to them, and nothing could notice. The sweep now asks Stripe directly what it believes about every
subscription on file and corrects the database, so a missed delivery heals within a day instead of
persisting invisibly.

### Fixed

**Raspberry Pi: the mouse pointer can now be hidden on the newer Pi OS compositor.** A Pi running
labwc — what Pi OS Trixie uses — kept its pointer on screen because hiding it is the compositor's
job there and labwc has no setting for it. It does have an action for it, though, so the installer
now binds that action to a shortcut and the kiosk launcher presses it once at startup. Found and
contributed by @awatterott (#409); the installer writes the shortcut without touching an existing
labwc configuration, and does nothing at all if the compositor is something else.

**A panel that is portrait by nature now runs that way.** A Lenovo ThinkSmart View — a tablet whose
screen is taller than it is wide — came up flipped, with a black bar and a smeared edge, because
every screen in the app insisted on being landscape and left the panel's own firmware to turn the
picture round, which that firmware does badly. The app now takes the panel as it finds it and turns
the content in software instead. Panels that are landscape by nature are unaffected, byte for byte.
Testing credit: @PowerSprout, for the panel and the patience (#390).

**Android TV: the setup screen no longer does nothing, or quietly dies.** On a TV box, several rows
of the setup screen opened settings pages that exist on phones and not on televisions. One killed
the app outright — the boot relauncher then restarted it, so from the sofa it looked like nothing
had happened at all. Each row now checks whether the screen it wants exists, and says so plainly
when it does not, instead of failing into silence (#392).

**A web player left running old code after a deploy now fixes itself.** Reloading the player during
the few seconds a server is restarting could leave the panel on a cached copy of the old player
while recording the new version as if it had updated — so it sat there, out of date, with nothing
left to tell it otherwise. One panel reported 2.1.0 for weeks against a 2.1.4 server. The player now
compares what it is running against what the server serves and reloads once when they disagree
(#389).

**After paying, Stripe dropped customers on the marketing homepage.** The return address Stripe was
given was built from the browser's `Origin`, which carries the host and nothing else — so a
customer who had just paid was sent to `https://<your-host>/#/billing`, and `/` is the public
marketing page, which ignores the part after the `#`. They saw the front door and no sign the
purchase had worked. It now returns them to the dashboard's own address, on whichever domain they
started from, so a white-label customer comes back to their own. Two further faults sat behind that
one and would each have kept it broken on their own: the address pointed at Settings, while the
"payment received" confirmation is shown by the Billing screen; and the dashboard matched that
screen's address exactly, so the `?payment=success` on the end sent the whole thing to the Displays
list instead. Both corrected, and the checkout, the cancel path and the billing portal now all
return to the same place.

**Every "Choose a plan" link we emailed a lapsing trial went to the front page.** The trial
reminder and trial-ended emails both pointed at the marketing homepage rather than the billing
screen, so the one thing those messages ask a customer to click threw away the part of the address
that says where to go. The mesh's deep links into another server's dashboard had the same fault.
Both corrected — and a guard now fails the build on any server-side link written that way, which is
how the same mistake reached three unrelated places.

**A paid subscription never recorded when its period ends.** Both live subscribers had no renewal
date stored, for two reasons that each fail in silence. A subscription that is created and then
simply runs emits `customer.subscription.created` and nothing more until it renews or changes, so
listening only for `updated` meant the first statement of the period end — and on an annual plan,
for a year, the only one — was never heard. And Stripe moved `current_period_end` from the
subscription onto its item, so the field that was being read had quietly become undefined and was
stored as "no date" rather than raising anything. Both shapes are now read, `created` is handled
alongside `updated`, and the stored date is logged so a missing one is visible.

**The platform plan overview counted organisations that were never updated.** `organizations.plan_id`
is written once when an organisation is created and never touched again — no payment updates it —
so the per-plan "organisations" figure reported every account on the plan they started with. An
operator reading it saw every account on Pro while a customer was paying for Home. It now resolves
the plan through the account owner, the way the device figure beside it already did.

**Signing in no longer fails on a password you typed correctly.** The login form asks for the
address first and reveals the password box once it knows which account you are signing in to.
Editing the address after that hid the box again but kept what was in it, so the next press sent
the *previous* account's password — a rejection nobody could explain from the screen, because the
box you would check was hidden. A browser password manager made it the common case: it cannot tell
which account an address-first form is for, so it fills the one password it has saved for the site,
and typing a different address on top left that password behind. Those rejections also counted
toward the per-account lockout, whose reply is deliberately identical to a wrong password, so
enough of them could lock an account that was being typed correctly. Changing the address now
clears the password with it, and a hidden password box is never submitted.

**A form that arrives already filled now signs in on one press.** Password-manager autofill and
automated tests fill both boxes before pressing anything, then press once — which only advanced the
form, sent no request at all, and left nothing on screen to explain why nothing happened. Once the
address has been identified, a password that is already in the box is submitted on the same press.
The organization lookup still runs first, so nobody is offered a password box that their identity
provider is going to refuse.

**Android: the player stopped re-opening its encrypted store twice a minute.** Building a
`ServerConfig` opens both preference stores to work out which one holds the pairing, and the
encrypted one is a Keystore round trip. `DeviceInfo.getDeviceInfo()` built two of them on every
call — and that runs on register, on re-register and on the 60-second heartbeat, all on the thread
that draws. On boards whose vendor Keystore is unreliable, the crypto library's wait-and-retry on
each failure turned that into a visible stall roughly twice a minute, for a value that cannot
change while content is playing. It is now built once per object, as the update checker already
did; the brightness control, which did the same thing per read and per write, follows the same
pattern. Diagnosed, traced and reported by @visimpres-glitch in #406.

**A kiosk page assigned from a dashboard on localhost never loaded on the display.** Assigning a
kiosk page builds a webpage widget pointing at that page's render route, and it took the address
from the dashboard's own browser bar. Anyone administering from the machine running the server —
`localhost:3001`, which is what the install instructions hand you — pinned every screen to an
address that means *itself*, so the panel asked its own hardware for the page and showed nothing.
New assignments now store the path alone and each player resolves it against the server it already
contacted; existing assignments carrying a loopback address are repaired as they render, with the
stored value deliberately left alone. Only that generated kiosk address is touched — a webpage
widget you deliberately pointed at a loopback service is left exactly as you set it. The kiosk
page's own tap handler also dropped optional chaining, which older embedded WebViews refuse to
parse at all, taking the whole page down with it rather than just that line.
Contributed by @MashaWaleed in #404.

**Tizen: multitasking resumes media, Return offers to exit, and a store-ready package.** Hidden
behind Smart Hub or another app, the TV pauses every `<video>` and the AVPlay session and nothing
restarted them, so a single looping video came back as a frozen frame (Samsung CO-MT-01). The player
now suspends on hide and restores on show, re-mounting anything that cannot simply play again.
Return on the playback screen used to drop the operator onto the Server URL form; it now opens
Exit / Change server / Cancel, D-pad navigable (CO-US-05). `./build-wgt.sh --store` builds a
consumer-store `.wgt` with the partner-only privileges and `background-support` stripped — the
Seller Office pre-test refused the SSSP manifest outright — and `tizen/STORE-SUBMISSION.md` carries
what to enter for the reviewer.

### Added

**A clock's date is a setting now, and its timezone is a list.** The date under a clock widget was
fixed: always shown, always the full weekday-and-month form, always three-quarters of the time's
size in the time's own colour, always underneath. It is now optional, offered in four formats
(full, long, medium and short), placeable above, below, left or right of the time, and given its own
size and colour — a date picked deliberately is no longer dimmed to 70% the way the inherited one
was. The format picker shows each option rendered in the operator's own locale rather than a
hardcoded American example, so what you choose is what you will see.

The timezone field became the browser's own IANA list with two shortcuts — *use dashboard timezone*
and *use server timezone* (the latter asks the server, which is the only one that knows). Where the
browser has no zone list to offer, older embedded WebViews among them, the field stays free text and
the server still refuses an invalid IANA name on save, so nothing silently becomes UTC. Existing
clocks are untouched: a widget with no date settings keeps exactly the date it had.
Contributed by @MashaWaleed in #403.

**NOC: this server's mesh, live.** Servers → Topology → *Open the live NOC* (or `#/noc`, instance
owner, only where the mesh is on): this server, what it reports to, what reports to it, and the
servers reached through a child, as an SVG graph with a list fallback. Roles from the pairing,
screen counts per node, links coloured by state with `lag_s` (never a guessed zero), acked/head
revision, outbox depth, cache bytes, and a pulse when a link's counters moved. One `GET
/api/mesh/noc` every 3 s while the page is open and visible — built in O(edges) from what the node
already holds; opening it starts no snapshot, cache fill or mesh read. Disconnect on a child's card
is the existing `DELETE /api/mesh/links/:id`. Either side of a link can now end it: the replica's
Topology and NOC gained *Disconnect* (the parent-side disenroll that had never been mounted), and a
primary's `/api/status` shows its uplink's live state.

**NOC readability + this server's health.** Chips now carry only the name, `n/m online` and an
alert ring (link down, copy lag unknown, or this server's `DATA_DIR` filesystem under 10% free);
roles and ids moved to the hover title, link captions appear on hover and on the selected server's
links, and a strip under the header shows this process's CPU, memory and free disk on every poll
(`—` when a probe cannot answer, never `0`). The screen table shows CPU / memory / storage columns
only when a listed screen has reported them, and hides the playlist column when no title exists.
Nothing new is scraped from other servers, and the poll is still one O(edges) read that moves
nothing.

**Scale-out: four things a 12-server estate showed.** A hub now marks a primary *down* the moment
its socket closes rather than at the next failed pull (a killed primary read "connected · copy lag
25s" for up to 30 s). A `workspace-replication` grant now carries the read categories it was
authored to imply (`health`, `identity`, …), so a copied screen's status follows its primary's
heartbeats instead of going stale on the replica. A replica's change-log cursor parks at the
examined head on a short page, so a second-tier hub's `acked/head` no longer sticks at the last
revision it was granted while its own copies keep the log moving (and the log can be pruned
again). The NOC's "N here" counts screens attached to *this* server, its edge captions sit by the
child instead of piling up at the midpoint of nine fan-in lines, and the drawer names every role
of a server that is primary, replica and hub at once.

**Scale-out, phase C3: a replica can keep the media files.** A replica paired with the new
`caches-content` role (a tick under the copy tick) stores the bytes of copied content rows on its
own disk as they are used — fetched only from `PRIMARY_URL`, checked against the row's size and
sha256, stored under the row's own filename so the ordinary readers serve them as local hits, and
prefetched one at a time as rows land — so a dashboard preview or a screen that has not downloaded
yet still gets its media while the primary is unreachable. A file the replica has never fetched
still answers `503 primary_unreachable`: nothing is invented. Bounded by `REPLICA_CACHE_BYTES` per
primary (10 GiB unless set), least-recently-read files evicted, a file larger than the cap never
stored; removed when the row is deleted on the primary, or when the link or the role goes. No grant
changes on the primary: the authority is the copy grant its operator already gave. Stock installs
gain an empty table and nothing else — no worker exists on a node without the role. Two-process
test: `server/test/scale-out-c3-e2e.test.js`.

**Scale-out, phase C2: screens on a replica.** A replica that took the new `terminates-players`
role when it was paired (a tick under the copy tick) may accept player connections for the copied
workspaces — once the *primary's* operator grants `player-events` on the primary, a write grant
nothing on the wire can set. The replica verifies each screen by asking the primary once per socket
(the token never leaves the primary; the replica keeps a hash so a known screen can reconnect while
the primary is away), serves assignments and media from its mirror, forwards every event as a
`player-event` write applied on the primary by the same code a directly connected screen runs, and
keeps a durable, ordered outbox while the primary is unreachable — proof-of-play is never thinned
or dropped, heartbeats coalesce. New screens pair to the replica and are provisioned on the primary.
Commands travel from the primary up the edge as `command-relay`; the replica's own dashboard sends
them through the primary, so there is one command path, and the dashboard socket now checks the
same `ALLOWED_COMMANDS` list the REST route always did. A replica without the role, or a primary
without the grant, behaves exactly as C1. Nothing ever redirects a screen to another server.
Two-process test with a real player socket: `server/test/scale-out-c2-e2e.test.js`.

**Scale-out, phase C1: one writer, many readers.** A second server can now hold a live, read-only
copy of another server's workspaces and serve their dashboards — the same tables, the same 40
route files, no mirror schema. It is the mesh, not a new cluster product: the replica is the
primary's mesh parent, paired with the usual code, carrying a new `serves-dashboard` role and a
new **workspace-replication** grant whose consent text says, next to the tick, that *passwords,
tokens and secrets are never copied*. The primary keeps a change log through SQLite triggers that
exist only while that grant does (`test_change_log_triggers_absent_without_replication_grant`), the
replica pulls a snapshot then every change over the mesh link, and rows that arrived that way are
tagged on the workspace (`origin_node_id`). Every write for a copied workspace is caught in the
tenancy resolver and forwarded to `PRIMARY_URL` with the operator's own token — status, headers and
body relayed as the primary answered, a `403` staying a `403` — and
`test_every_mutating_route_passes_resolveTenancy` fails the build on a mutating route that skips
that resolver. `PRIMARY_URL` has no default; unset, writes answer `409` and nothing is discovered.
Reads keep working when the primary is down, writes answer `503 primary_unreachable`, and
`lag_s` reads `null` rather than zero. Sweeps, data-source polling and lifecycle emails run for a
node's own rows only. Players stay on the primary in this phase; content bytes are fetched through
per request; playback history is not copied. `server/test/scale-out-e2e.test.js` boots two real
processes — a self-hosted primary and a hosted-shaped replica — and diffs their answers route by
route, in both directions, which is the I8 test ARCHITECTURE.md had been carrying as a gap.
Workspace edits (rename, members, invites, create) and imports that name a copied workspace are
forwarded the same way, and Reports on a copied workspace says that playback history lives on the
primary. Operator guide: `docs/scale-out.md`.

**Support access — consent-gated, time-boxed, revocable.** The login page's "Support Access" field
and the Settings token generator have existed since the first open-source release with no server
behind them (both endpoints 404'd). They now work, around one rule: a token we sign is only honoured
against a **request code your instance generated** (Settings → Support Access, 24 h, single use), so
our key is not a key to every install. The session it opens is a `platform_operator` — cross-org
read/write, none of the owner powers — expires with the grant, appears in Settings with an *End
session* button that takes effect on the next request, and is written to your activity log at every
step. Self-hosters can point `SUPPORT_PUBLIC_KEY` at their own key to trust a different support desk,
or none. See `docs/support-access.md`.

## 2.1.4 (2026-09-17)

### Fixed

**Multi-zone panels no longer flash a "Connecting" overlay on cold boot.** A follow-up to the
cold-start-into-zones fix: a zoned panel renders through the zone manager rather than the single-zone
controller, so the boot "Connecting to server..." status was shown on top of the restored zones for a
few seconds until the online catch-up cleared it. It is now suppressed while zones are already up.

Added regression unit tests for the pieces that were breaking: the shared layout-mode decision (so
the cached cold-start and the live update can never diverge again), the remote-view capture pacing
(rate-limit floor and backoff cap), the D-pad direction geometry, and the accessibility self-enable
list merge (preserves other services, no duplicates).

## 2.1.3 (2026-09-17)

### Added

**Provisioned panels can enable the ScreenTinker accessibility service by themselves.** The
accessibility service is the durable way to mirror a panel's whole screen in the remote view (it
survives updates, unlike the screen-record permission that is wiped on every app restart) and the
only way the remote arrow keys work. Until now it could only be turned on by hand at the panel or by
a per-boot ADB command. A panel granted `WRITE_SECURE_SETTINGS` once at provisioning
(`adb shell pm grant com.remotedisplay.player android.permission.WRITE_SECURE_SETTINGS`) now enables
its own accessibility service on every boot, so whole-screen remote view and the remote D-pad keep
working across reboots and updates with nobody at the screen. Without that one-time grant the app
does nothing new and the operator is still nudged toward Settings. See
`docs/device-owner-provisioning.md`.

### Fixed

**A rebooted device no longer shows offline for several minutes while it is actually back.** Online
status was pushed to the dashboard only when a device re-registered (one shot); heartbeats kept the
database current but told the panel nothing, and the panel never re-synced when its own socket
reconnected. So a device that rebooted and resumed playing could sit "offline" on the panel until its
next periodic re-register, up to five minutes on the web/BrightSign player. The panel now re-syncs
whenever its own socket reconnects, and a heartbeat re-broadcasts online on the offline-to-online
transition, so a recovered device flips back within one heartbeat.

**Remote-control arrow keys work again.** In a device's Remote tab, taps and swipes worked but the
D-pad arrows, Enter, and Center did nothing. They were routed to a shell `input keyevent`, which
needs `INJECT_EVENTS` (a signature permission the app cannot hold, even as device owner), so they
failed silently. The arrows now move a highlight box around the on-screen items through the
accessibility service, and Enter / Center taps the highlighted item, so a panel can be navigated
entirely from the dashboard even on screens that only respond to a remote. The highlight clears when
the operator taps directly, leaves the screen, or ends the session. Requires the ScreenTinker
accessibility service enabled on the panel (see the self-enable note above).

**The remote live view no longer flickers, and keeps up with control.** On a panel using the
accessibility capture path, the screen mirror occasionally dropped a single frame back to just the
player's own window (a flicker between the real screen and the playlist) whenever Android rate-limited
its screenshot API; those misses are now skipped instead of shown. The stream also grabs a fresh
frame right after each remote tap or key press, and no longer backs off as far under load, so driving
a panel feels responsive rather than lagging seconds behind.

**Multi-zone panels no longer flash fullscreen on a cold start.** A panel on a multi-zone (or
video-wall) layout restored its cached playlist on boot through the single-zone path, so after a
reboot or power cut it came up as one fullscreen rotation and only snapped into its zones once the
server reconnected. The offline cold-start now restores the layout shape too, so a zoned panel boots
straight into its zones.

**Operator "force update" now overrides the phantom/backoff OTA holds.** A display on a genuine
prerelease core (for example a one-off `-diag` build) could not self-recover to stable: the #144
phantom guard deliberately refuses to chase an older-core prerelease, and the dashboard "force
update" hit the same hold and silently reported "already on the latest version". `ota-breaker.decide()`
now takes a `forced` flag; a forced check on a client strictly BEHIND latest returns `forced-override`
ahead of the `superseded-prerelease` and `rate-backoff` holds, while an unforced check is held
exactly as before. It never forces a downgrade or a same-version reinstall, and the server-side OTA
kill switch still wins. The Android player sends `forced=1` only on an operator-forced check, never
the 30-minute timer. (#369)

## 2.1.2 (2026-09-17)

### Added

**Live TV / IPTV as a playlist item.** Add a **live stream** in the content library: an HLS
(`.m3u8`) URL the screen opens itself. The URL can be a LAN address (venue and hotel IPTV live on
10.x / `.local`), because ScreenTinker never fetches or restreams it: the bytes go straight from
your source to the screen, so a 5 Mbps channel on 40 screens is not our WAN bill. A live item is
ordinary content (`video/hls`): it takes tags, schedules, from/to windows, conditions, fit and
weight, and shuffles like anything else. Its duration is **dwell** (how long to stay on the channel,
default 5 minutes); set it to 0 to stay until the item is skipped by a schedule, a condition, or the
playlist moving on. Plays on the web player (native HLS on Safari / BrightSign / webOS, and a
lazily-loaded bundled hls.js on Chrome), Tizen, and native Android (ExoPlayer). E-ink skips live
items, and a player too old to know about `video/hls` is not sent them, so nothing sits on a black
screen. A live channel works in a full screen or a single zone of a multi-zone layout.

**Native RTSP camera feeds on Android.** The same "Add live stream" also takes an `rtsp://` URL (an
IP camera or NVR, credentials in the URL allowed) and plays it directly on the **native Android
player** (ExoPlayer, forced over TCP so it works through firewalls and on cameras that refuse UDP).
This is Android-only, and gated: the `video/rtsp` item is only ever sent to a screen that declares
`playback.rtsp`, so browsers, BrightSign/webOS, Tizen and e-ink never receive an rtsp item they
cannot open. RTSP does not fan out (a camera caps its own concurrent sessions), so for many screens
off one camera, or for non-Android players, still run an on-site RTSP-to-HLS bridge (for example
go2rtc) and point a `video/hls` URL at its output.

**Tags and metadata on content, and shuffle / weighted-random playlists.** Tag a file in the
library (`promo, lobby`) or attach key=value metadata. A playlist item can skip unless it has (or
lacks) a tag, or unless a metadata field matches, using the same condition picker as the
data-source gate, with a When dropdown. Tags and metadata are copied onto the published snapshot so
a screen still skips with the WAN down.

**Order on a playlist: in order (default), shuffle, or weighted random.** Shuffle draws from a
no-repeat bag: every item plays once per cycle, and the bag is reshuffled so the same item never
plays twice in a row across a bag boundary. Weighted uses each item's weight (1-1000, default 1) and
avoids playing the same item twice in a row when another eligible item exists. Draft vs published,
same as every other playlist field: publish to push to devices. Old players ignore the extra fields
and keep playing in order.

Wall followers and group-sync members still play in order; the leader index / shared clock is the
source of truth. Multi-zone Android and multi-zone e-ink stay sequential; web, Tizen, BrightSign /
webOS (web player), native Android fullscreen, and single-zone e-ink shuffle. The same zoned layout
therefore shuffles on web/webOS/BrightSign and plays in order on Android and e-ink.

**A device's default image now actually shows when there is nothing to play.** The Default/standard
image under Device settings (`devices.default_content_id`) was stored but never sent to any player or
rendered anywhere, so a screen with no playlist, an empty playlist, or a playlist whose only items
are outside their schedule window went black. It is now resolved into the socket payload
(`default_content`) and rendered as an idle fallback by the web player, native Android, Tizen, and
e-ink, instead of a black frame. Image only (a video/URL default is ignored, e-ink included), and the
local file is pinned for offline so it still appears with the WAN down. This is the supported answer
to LED-wall off-hours: set a default image instead of building a black-image playlist with a
timetable. Old players ignore the field and keep showing their idle screen.

### Fixed

**The slide editor no longer plays entrance animations while you are arranging a slide.** Switching to
any slide but the first replayed its entrance, so elements were mid-flight (faded out, sliding in) and
could not be grabbed until the animation settled, which made dragging things around maddening. The
canvas now shows every slide settled, the way PowerPoint's editor does; the entrance plays only when
you click **Play entrance** (motion still previews while you are editing an element's animation on the
Motion tab).

**Security: TOTP recovery codes are now 128-bit, and older codes keep working.** Recovery codes were
40-bit (5 random bytes) stored as an unsalted SHA-256, which is brute-forceable offline if that table
ever leaked. New codes are 128-bit (16 bytes, shown grouped in fours for legibility). No one is locked
out: verification hashes whatever the user types and looks the hash up, so a pre-existing 40-bit code
still matches its stored hash, and only newly issued codes (at setup or a manual regenerate) are
longer. The two-factor input fields were widened so the longer code can be entered.

**Security: a widget colour/background value can no longer beacon to an external URL.** `safeCss`
blocked `url(...)` but not the other CSS functions that fetch a resource without that token, so a
value like `image-set("//host/beacon.png" 1x)` passed and loaded the URL when the widget rendered
(a tracking beacon or render confirmation, no script). Blocked `image-set()`, `image()`,
`cross-fade()`, `paint()` and `element()` (and their prefixed forms); legitimate colours and
gradients are unaffected. Also scoped a slide deck's voiceover-duration lookup to the deck's own
workspace, so its warnings can no longer probe whether a content id in another workspace exists.
**Discarding a draft no longer strips per-item schedules.** A discard rebuilt the playlist's items
from the published version but dropped their per-item schedule blocks (dayparting and validity): the
published structure never captured them and the re-insert never wrote them, so discarding an unrelated
draft edit silently removed the schedules from every item. Publish now captures the blocks into the
structure, and discard restores them.

**Bulk actions are safer, and an embedded panel's cursor stops drifting.** The bulk duplicate action
ran its inserts without a transaction, so a mid-batch failure left a half-duplicated selection; it is
now atomic like every other bulk action. Paste also accepted a schedule block with no days (stored as
a block that never plays); it now requires at least one day, matching the normal editor. And an
embedded e-ink panel's playlist cursor no longer advances as a side effect of a metadata poll or a
dashboard preview, only a real device render moves it, so a monitor polling the info endpoint can no
longer make a panel skip an item.
**Security: token-scope and stale-membership gaps.** Four workspace-scoping fixes from the review. The embedded (e-ink) device-content router was mounted outside the API-token scope gate, so an `agency` or `billing:read` token could read a device's rendered content in its workspace; it now accepts only read-ladder tokens. Workspace export and import trusted the JWT's `current_workspace_id` without re-checking membership, so a user removed from a workspace but still holding a token could export its branding or import into it and overwrite its branding; both now re-validate the claim against current access. A schedule PUT could set a `zone_id` belonging to another workspace's layout (POST already checked); it now validates it. And a content upload accepted a `folder_id` from another workspace (edit and batch-move already checked); it now validates it. None is cross-tenant data disclosure.
**Security: read-only members could create content in their workspace.** The read-only-viewer gate was enforced on edit and delete but missing on the CREATE routes, so a `workspace_viewer` could still upload content, add remote/YouTube/live-stream content, create widgets, upload fonts, add custom shader transitions, create kiosk pages, and create or duplicate layouts. Added a shared `denyReadOnly` gate to those routes (and to the custom-shader delete, which scoped by workspace but not role). This is the same read-only escalation class as the slide-deck and token fixes; none of it is cross-tenant.

**Data-source `play_when` gating and custom shader transitions work on live devices again.** The
device payload query left `workspace_id` out of its column list, so the value passed on to the
payload builder was always null and the two features that key off it (an item that plays only when a
data-source field matches, and a workspace's uploaded shader transitions) silently no-opped on every
real screen while passing in tests that supplied a workspace id. Added the column to the query, and
to the dashboard preview payload, which had the same gap.

**A cyclic or over-deep playlist nest can no longer crash publish.** Playlists nest one level deep,
enforced when a child is added. But the snapshot builder's depth guard was dead code (it reset the
depth to zero on every recursion), and the bulk `paste` action skipped the one-level checks the
single-item add path runs. A row written by some other path (an import, a migration) that formed a
cycle, or a paste that built a second level, would recurse until the stack overflowed and publish or
preview returned a 500. The builder now tracks the nesting depth and the ancestor chain and refuses a
cycle or an over-deep reference, and paste enforces the same one-level guard as add.
**Security: the e-ink/embedded renderer no longer makes unguarded server-side fetches (SSRF).** When
a device's content is a remote URL, the embedded snapshot renderer fetches it on the server. Three of
those paths bypassed the SSRF guard the media proxy and data-source fetcher already use: the native
layout renderer fetched a zone's URL with no vetting at all, and the remote-image and remote-page
paths vetted once then fetched with an unpinned client, so a hostname that resolves to a private
address at connect time, or a public URL that redirects to one, reached them. Any workspace editor
could point content at `169.254.169.254`, `127.0.0.1`, or a LAN service and have it rendered into a
snapshot every device pulls. The two image fetches now go through `guardedRequest` (vet + socket-pin +
redirect re-vet), the Chromium page render vets every request it makes and aborts any to a
private/reserved address, and a known non-image URL skips the image probe entirely.
**Security: a read-only member could reach live screens (slide decks + agency tokens).** Two authorization gaps let a `workspace_viewer` perform writes the role is meant to forbid. Slide decks had no read-only gate: a viewer could create, edit, PUBLISH (which builds slide widgets and a playlist and pushes a playlist-update to every screen) and delete decks. And `POST /api/tokens` gated only on workspace membership, so a viewer could mint an `agency` token with auto-publish and push content to live signage through the agency surface, which does not re-check the owner's role. A viewer is now denied deck writes/publish/delete (matching playlists and schedules) and may mint only a read-scoped token.
**Security: a non-string widget config value could bypass HTML escaping.** `escapeHtml` returned a
non-string argument unchanged, so a widget `config` field set to a JSON array/object (weather
`location`, social `platform`/`query`, rss `feed_url`) reached the render output unescaped and was
string-coerced there, which for the rss JS-string context meant arbitrary script in the widget
document. Non-`slide` widget config is not normalized, so the array reached the sink intact. Fixed by
coercing with `String()` before escaping, matching the slide renderer. These are the escaped
built-in widgets whose only defense is this escaping.

**Schedule and play-window edits now tell you they need a Publish.** Setting a play window on an item
(`play_from` / `play_until`) saved silently, so it was easy to set a time frame, see nothing change on
the screen, and conclude the timetable was broken when the edit was only a draft. It now shows the
same "publish the playlist to push it to devices" cue the schedule dialog already gave. The
draft/published model is unchanged: a screen keeps playing the last published snapshot until you
Publish, which is why an unpublished schedule looks like "it always plays".

**A zero-length schedule window (start time equal to end time) is now rejected.** Such a block
evaluates as never active, so the item silently vanished instead of playing, the mirror image of the
"schedule ignored" report and just as confusing. The editor and the API both refuse it now, with a
message pointing at the overnight-window form (make the end earlier than the start, or use 24:00 for
"until midnight").

**A slide background image no longer tiles.** The slide background layer set `background-size:cover`
but never set `background-repeat`, so the CSS default of repeat tiled any image whose intrinsic size
cover could not resolve (an SVG logo/wordmark used as a background, or a raster before its dimensions
had loaded). A branded background showed a column of repeated marks down one edge, and because the
slide iframe is rebuilt every cycle it reappeared on each reload. Pinned `background-repeat:no-repeat`
on the background layer; cover never wants tiling.

**Harden a live slide element (clock/date/countdown) against old-WebView repaint ghosting.** On some
older Android System WebViews a live element that rewrites its text every second composites the new
glyphs over the old without clearing, so they smear into a repeated ghost column (a room-sign clock
whose minutes appeared to "repeat down the edge"). Each live element is now pinned to its own
compositing layer (`translateZ(0)`, an identity transform) so the WebView re-rasterises it cleanly
each frame. This could not be reproduced on a current WebView in-house, so it is a defensive fix for
old field panels; where a panel still shows it, updating the panel's System WebView is the real remedy.

## 2.1.1 (2026-09-16)

### Added

**Checkbox selection on a playlist, and bulk actions that write the same fields the
players already honour.** Shift-click a range, Select all, then copy / cut / paste /
delete / duplicate, set duration, from/to, days-and-hours, activate or deactivate,
log plays or don't, fit (layout / fit / fill / stretch), drop a transition widget
in front of each selected item, or skip unless a data-source field matches.

Deactivated items are dropped from the published snapshot, so a BrightSign still on
an old player skips them too. Fit and "don't log" are additive: old players inherit
the zone and keep logging. The data-source condition fails open if the bag is missing.

The data-source "skip unless a field matches" condition is evaluated on every player — web,
native Android, Tizen, the embedded/e-ink renderer, and BrightSign / webOS (which run the web
player) — from the same `_ds` value bag, and fails open when the bag is missing.

**From / to on a playlist item, next to duration.** Duration is still how long the file stays on
screen when it plays. The new fields are an eligibility window: if the screen's local now is
outside it, the item is skipped. Empty means always in the loop. This is an interval (3am inside
the span plays), not a daypart — the clock icon still does Mon–Fri 9–5. The two AND together.
Evaluated on the player (web, Android, Tizen, BrightSign/webOS via the web player, e-ink via the
embedded renderer) so it works offline. Fails open. Rechecked at item boundaries. Times are
`YYYY-MM-DDTHH:MM` in the screen's zone, never UTC. Old players ignore the new fields and keep
playing everything.

The Outlook calendar **shows** those windows on a playlist event (peek + stacked labels). It does
not write `schedules` rows for them. Open playlist from the peek to edit.

### Fixed

**Tablet room-sign panels can fill the screen.** Added 3:2 / 2:3 and 16:10 / 10:16 to the slide-deck
aspect options. A panel like an 800x1200 ThinkSmart is exactly 2:3, so a 16:9 deck could never fill
it: it letterboxed, and on a glossy panel the black bars reflect the room. Authoring the deck at
3:2 (landscape) now fills such a panel exactly. The renderer already accepted any ratio; only the
editor's picker and the deck whitelist were gating it.

**`busy_timeout` on the database connection.** The main connection now waits up to 5s through a
brief writer lock instead of failing a statement with "database is locked". better-sqlite3 defaulted
this to 5s (so the native path never saw it); the node:sqlite fallback opened with none, so a boot
migration contended by the WAL checkpointer could fail. Matches the native driver's behaviour.

## 2.1.0

### Added

**A plugin system, off by default.** Self-hosted operators can drop a folder in `DATA_DIR/plugins`,
enable it as platform admin, and restart, to add widget types, data-source resolvers, optional
API routes, and named hooks (`device.offline`, `device.online`, `playlist.published`,
`content.uploaded`, `plugin.submitted`, `plugin.approved`, `plugin.rejected`) without forking core files. Unset `PLUGINS_ENABLED` and the loader does not
scan, does not `require()` plugin code, and `/api/admin/plugins` 404s. Plugins are trusted local
code (no sandbox, no marketplace, no phone-home). A broken plugin is marked `error` and does not
prevent boot. Built-in types cannot be shadowed. Widget plugins render server-side HTML on the
existing `/api/widgets/:id/render` path. Samples: `plugins/countdown`, `plugins/json-api`,
`plugins/webhook`. Password fields are never returned by GET; blank PUT keeps the stored secret.
Documented in `docs/plugins.md`.

**Upload a plugin zip; it does not run until you approve that exact tree.** Workspace editors can
submit a `.zip` from the dashboard. The archive is inspected against a file allowlist (no zip-slip,
no symlinks, no `package.json`, no shell scripts) and sits in a quarantine directory the loader
never scans. Platform admin reviews the file list and `plugin.json` on Admin → Plugins, then
approves or rejects. Approve copies the tree into `DATA_DIR/plugins` and pins its sha256 on an
allowlist; it does not enable. Enable + restart still required to `require()`. After that, an edit
on disk that changes the hash is a load error, not a new payload. Drop-folder installs keep working
as before; **Pin** locks one of those to a hash the same way. Admin can inspect each file
(plugin.json and index.js) before approving. This is the human gate, not a
sandbox — plugins remain trusted code once they load.

**Upload a PDF and it becomes a playlist.** Each page is rendered to a full-HD image, the pages land
in a folder named after the document, and a playlist of the same name plays them in order. A
16:9 slide deck exported to PDF comes out at exactly 1920x1080; a portrait document shows with side
bars on a landscape screen, which is what every other CMS does with a PDF and is the right outcome.
Text becomes pixels, so it is no longer searchable or editable, and the pages take the usual image
duration until you change it.

⚠️ The rendering happens in the uploader's browser, not on the server. The server never parses a
PDF, gains no PDF dependency, and its upload allowlist is exactly as strict as before — the pages
arrive as ordinary PNGs through the ordinary path. That is deliberate: every server-side renderer
that is not copyleft needs either a canvas shim or a headless browser, and a PDF parser is a large
thing to bolt onto an upload endpoint. pdf.js (Apache-2.0) is vendored under `frontend/vendor/pdfjs/`
with its codec licences beside it, and loaded only when a PDF is actually uploaded. The dashboard
CSP gains `'wasm-unsafe-eval'` for the image codecs; that permits WebAssembly compilation only,
not `eval`.

**Room-booking signs in every language.** The iCal data-source room output (Busy / Available, "busy until" / "free until", today / tomorrow, all-day) is now produced from a per-language table covering all ten dashboard locales and defaults to English instead of German. An unknown locale falls back to English; the `status_de` / `status_en` payload fields are kept for back-compat, and the data-source language picker is driven from `getAvailableLanguages()`.

**Dutch (nl) dashboard language,** at full key parity.

**Secret fields encrypted at rest.** Secret fields in `data_sources.config` and `plugin_state.settings` are stored AES-256-GCM encrypted (key derived from the instance JWT secret, via `lib/secretbox`), with a one-time boot migration for existing rows. GET redaction is unchanged; rotating `JWT_SECRET` makes stored secrets re-enterable.

**Per-plugin network egress allowlist.** A plugin may declare `network.allow` in `plugin.json`; its fetches are then constrained to those hosts before the SSRF guard runs. Undeclared means unrestricted (still SSRF-guarded: loopback / link-local / cloud-metadata always refused).

**Certified-hardware affiliate links.** The certified-hardware page carries disclosed affiliate buy links (`rel="sponsored nofollow"`), and the homepage links to the page.

### Changed

**Playlists "Show auto-generated" toggle now hides "Scheduled:" playlists.** Content-only schedules create a throwaway one-item playlist that was never flagged `is_auto_generated`, so the toggle could not hide it. New ones are flagged at creation and a one-time migration backfills existing rows (structural selector, never the display name). Schedule edits now rewrite the generated playlist's item and garbage-collect the orphan.

The homepage deployed-screens count is labelled "(self-reported, opt-in only)", and the Data Sources empty state no longer names a specific provider ("any public iCal feed").

### Fixed

**No black flash between clips (web player).** Plain solo videos now warm-play muted offscreen and mount on the first presented frame, holding the previous frame instead of blanking the stage while the next clip loads. A configured transition still wipes.

**Portrait panels driven in landscape now fill the screen.** Orientation fit accounts for the panel's native aspect, so a landscape slide on a native-portrait panel (e.g. an 800x1200 room-sign tablet) is rotated to fill instead of letterboxed into a portrait stage.

## 2.0.10

### Added

**A public Certified Hardware list, at `/certified-hardware`.** The device models that have been
tested, what each one actually does rather than what the box claims, which are only community
reported, and which are not supported and why. Reseller agreements point at this page, so entries
that carry a support obligation live in a data file in the repository and reach the page only
through a commit. Anyone can report hardware that works for them, and an approved report is
published alongside, clearly marked as untested and carrying no support commitment.

**LG webOS 4, 5 and 6 panels can run the player.** They ship browser engines older than the player's
JavaScript needs, so until now they loaded nothing; the documentation said as much. The server now
serves a second copy of the player at a separate address, transpiled ahead of time for those older
engines, along with matching copies of the service worker and the optional live-video and talk
scripts. Panels new enough for the normal player are unaffected and never see it. A panel older
still than webOS 4 is told so plainly instead of showing a black screen.

The transpiled copies are built by a script and committed, rather than being produced on demand, so
nothing is transformed while a request is waiting and the build tool is not needed to run the
server. A guard fails the build if a committed copy drifts from its source, and a second guard
compiles every script the old engine loads and fails if any of it would need downlevelling. Layout
features those engines lack have been replaced throughout the pages a panel renders, with the
bounds preserved rather than approximated, so modern panels look identical. Contributed by
@MashaWaleed in #343.

@MashaWaleed authored 5 of the 21 commits in this release, and the webOS 4/5/6 player is entirely
their work: five revisions across four review rounds, including the ahead-of-time build, both
guards, and the compatibility sweep across every surface a panel renders.

### Fixed

**The live view degraded silently after every update, and nothing said so.** Screen-capture consent
does not survive the app restarting, and an update restarts the app. The flag recording that a panel
had been granted whole-screen capture had been written since the feature shipped and was never read,
so every update quietly dropped a panel to drawing only the player's own window: the remote view
showed the playlist and went blank over Settings, with no error anywhere. A customer reported exactly
that on two panels after one update. Panels now report which capture tier they are actually on, the
dashboard explains it and points at the accessibility service, which captures the whole screen and
survives updates, and the grant re-arms itself on restart where that can be done without a dialog.

⚠️ Being the device owner does not guarantee a silent grant, which is an OEM decision rather than
something ownership implies. So an automatic restore is a probe: if a consent dialog appears it is
withdrawn within a second and a half and that panel never asks again, because a dialog left sitting
over live signage with nobody there is worse than the degraded capture it was trying to fix.

**The dashboard never reported a single client-side error.** The player has posted its JavaScript
errors to a rate-limited sink for a long time; the dashboard posted nothing, so every one of the 201
error reports on production came from the player. A customer hitting a broken dashboard was
invisible — the missing `esc` import that left three dialogs dead for weeks, live, behind a green
test suite, was exactly this shape: a ReferenceError in a click handler that nothing was listening
for. Uncaught errors and unhandled promise rejections are now captured and sent to the same sink,
fingerprinted so a repeat is one entry rather than thousands, and visible in the existing admin
viewer. Failed image and script loads are ignored, since they are asset problems and would drown the
real faults. The same `PLAYER_DEBUG_REPORTING` kill switch covers it.

⚠️ The reported URL is redacted to origin, path and hash route. The query string is never sent, from
either the path or the hash: this origin carries single-use credentials there (`?k=` enrol keys,
`?reset=` password-reset tokens) and the sink is unauthenticated.

**The audit trail could not tell success from failure.** `activityLogger` gated on
`res.statusCode < 400`, so a mutation that failed left no row at all — from the data, a playlist
publish that returned 500 looked exactly like one that never happened. Production carried 12,667
audited requests and zero recorded failures outside the explicit login-failed event. Requests now
record the status they actually returned, in a new `activity_log.status_code` column, and failures
are kept rather than discarded.

The same middleware wrapped `res.json`, so it only ever saw responses that happened to be sent as
JSON; a route replying with `res.send`, `res.sendStatus`, `res.end` or an unhandled throw was never
audited at all, which made audit coverage depend on how each handler chose to reply. It now hooks
`res.on('finish')`, which fires once per response however it was sent and reads the status when it
is final.

Auditing is gated on ownership: a row is written when the request belongs to an authenticated user
or a known device, or when it is a 5xx. Anonymous requests are not audited, which matters because
the public surface is scanned constantly and carries high-frequency anonymous endpoints. That
property used to hold by accident — an endpoint could opt out by not replying with JSON, and the
widget telemetry route did exactly that on purpose — so it is now stated and tested rather than
inherited. One consequence: `POST /api/telemetry/report` is anonymous and is no longer audited.

**Every OTA left a copy of the APK behind, forever.** The update cleanup swept
`getExternalFilesDir(DIRECTORY_DOWNLOADS)`, but staging tries internal storage first and almost
always succeeds there, so the downloaded APK sat in a directory cleanup never looked at. One whole
APK stranded per superseded version, in the same internal storage the next update then checks for
free space. Invisible at 9MB; not at 29.6MB. Cleanup now sweeps every directory staging can choose,
reading the one candidate list rather than repeating an entry of it, so a future staging location is
swept automatically. Confirmed on-device before the fix: after a clean 2.0.8 to 2.0.9 update the
player logged that it was clearing update state while the 29.6MB APK remained on disk.

### Changed

**The Android APK is 44% smaller.** 2.0.9's live-video publisher added the WebRTC native library for
all four ABIs, and AGP's default packaging stored those ~43MB uncompressed so they could be mapped
straight out of the APK. That default assumes a per-ABI split delivered by Play; ScreenTinker
sideloads one universal APK over its own OTA, so every device carries four copies and runs one.
Compressing them (`useLegacyPackaging`) takes the download from 52,724,535 to 29,557,559 bytes and
the installed footprint from ~52.7MB to ~41MB — smaller on both counts, because only the matching
ABI is ever unpacked and the other three go from stored to deflated. Android does the unpacking at
install time; nothing in the player changed. The v1 JAR signature MDM signage requires is unaffected
(the output filename is unchanged, so `resignReleaseV1` still runs — verified with jarsigner).

## 2.0.9

### Added

**Live video (WebRTC).** An optional path that shows sub-second video of what a screen is actually
playing, alongside the existing screenshot stream. With a [go2rtc](https://github.com/AlexxIT/go2rtc)
sidecar and a publishing player, one screen can be watched by many dashboards without asking the
device to encode a separate stream per viewer; ScreenTinker is only ever the signaling proxy and
never becomes an SFU. Off by default at every level (server master gate `LIVE_VIDEO_ENABLED`, per
workspace, per device), so enabling the sidecar never silently starts streaming. The Android
publisher was rewritten onto a WebSocket + trickle-ICE path (native libwebrtc drops the inline
HTTP-answer candidates that browsers tolerate), and its foreground service was hardened against the
ANR and native crashes that came from disposing a `PeerConnection` from its own callback. The
dashboard plays WebRTC first, then falls back to MSE/HLS, then to the screenshot stream. Documented
in `docs/live-video.md`.

**A VP8/VP9-capable go2rtc image.** Stock go2rtc registers only H264/H265 for WebRTC ingest, so a
publisher with no H264 encoder gets its video rejected and no frames flow. This is invisible for
browsers and real phones (all offer H264) but bites the Android emulator, whose only H264 codec is a
software encoder libwebrtc excludes. `docker/go2rtc-vp8/` builds an image that adds VP8/VP9 to the
receive set with a one-function patch, for emulator testing and unusual hardware. Real hardware does
not need it.

**Talk: voice intercom and PA broadcast.** Operators can now talk to screens over the same go2rtc
path, in Opus. Per device, Talk is one-way by default (operator mic to the screen's speaker, so it
works on a mic-less display) with a separate 2-way button that appears only when the device declares
a microphone. Per group and per workspace, a one-way PA broadcast fans a single operator stream out
to every device in scope, listen-only, so a whole group's mics never mix into noise. The operator
can optionally share a webcam, shown fullscreen over the content on the screen; content audio and
video duck while talk is active and restore on stop, and hardware echo-cancellation on the device
stops the operator hearing themselves. Talk is fail-soft: any failure just leaves no audio and never
touches playback or live video.

**Talk is gated per organization, with a per-org TURN/STUN.** Talk is off by default and enabled per
org: a global `TALK_ENABLED` master switch plus each organization's own `talk_enabled` flag, both
required. A platform admin sets it under Admin → Organizations, where an organization can also
provide its **own ICE (STUN/TURN) servers** — a JSON override that applies to that org's live video
and talk alike, falling back to the sidecar's `GO2RTC_*` servers when unset. `lib/org-webrtc.js`
resolves both from a device or workspace up to its org, and every talk endpoint enforces the flag
server-side.

**Trial expiry actually happens.** The 14-day Pro trial used to end only when the user next opened
Billing, paired a screen, uploaded content, or a screen reconnected; anyone who went quiet stayed on
Pro indefinitely (283 of 421 hosted accounts on 2026-09-12). A nightly sweep (`services/trialExpiry.js`,
14:00 UTC) now moves every lapsed trial to Free through the same `expireTrial()` the lazy path uses,
and pushes each affected screen its access-gated playlist so an extra screen that is connected stops
at once. Two emails go with it, once per user: "your Pro trial ends in N days" at three days out, and
"your Pro trial has ended" after the downgrade, each naming which screens stop and what it costs to
keep them. Off entirely under `SELF_HOSTED=true`; emails also need `HOSTED_INSTANCE=true`. The
expiry email only reaches trials that lapsed within `TRIAL_EXPIRED_EMAIL_MAX_AGE_DAYS` (default 30),
so the first sweep on a deep backlog downgrades silently rather than mailing months-old signups. New
columns `users.trial_expired_at`, `trial_ending_email_sent_at`, `trial_expired_email_sent_at`; the
Billing page shows "Your Pro trial ended on …" for a downgraded account.

### Fixed

**A dashboard push could re-enable a paywalled screen.** Only the three device-register paths
consulted `checkDeviceAccess`; the ~20 dashboard-side pushes (playlist, content, layout, widget and
group edits, the scheduler, mute-sync, data-source refresh, video walls, releases) and the offline
flush in `lib/command-queue` all sent the raw playlist, so assigning content to a blocked screen
brought it back until its next reconnect. `buildPlaylistPayload` — the only builder exported for
delivery — is now the gated one; the dashboard preview uses `buildPlaylistPayloadUnchecked`.

**Blocked screens said "Device Limit Reached" instead of "Trial Expired".** The trial-expired branch
was keyed on `trial_started`, which the downgrade nulls first, so it could never fire. It now keys on
`trial_expired_at` and tells the owner their trial ended.

## 2.0.8

The first release since 2.0.7, and a large one: two new subsystems, a new player platform, and
every open issue on the tracker.

### Added

**Content approval workflows and version history.** A workspace admin can require approval before
anything goes live. It is off by default for every existing and new workspace, and turning it on
changes nothing that is already playing. Draft, Submitted, Approved, Published, with a Changes
requested path and a reviewer comment. Approval binds to an immutable revision and to the stamps of
everything it depends on, both rechecked at the decision and again at publish, so an edit after
approval invalidates it rather than shipping unreviewed. Nobody can approve their own submission or
one containing changes they authored. A single release policy in `lib/release-policy.js` is
consulted by every path that can change a screen: playlist and deck publish, widget, layout and
content edits, agency auto-publish, and schedule-generated playlists.

Version history is always on, for content, playlists, layouts, slide decks and widgets, with one
revision model. Every revision records who made it, including whether it came from a person, an API
token, an import, a mesh peer or a restore. Revisions can be previewed, compared and restored, and a
restore creates a new draft attributed to the restorer rather than rewriting anything. Replaced
media bytes are retained so an older revision stays viewable, under a bounded retention that never
prunes what is live, pending review or a migration baseline. Widget config secrets are redacted in
every history response. Documented in `docs/approvals-and-history.md`.

**Data sources.** A workspace can register an external source and bind widget and slide fields to
it with `{{ds:name.field}}`. iCal is the first integration, aimed at room booking panels: a sign
knows whether the room is busy, what is on next and when it frees up. Fetches go through the SSRF
guard with pinned DNS, a body cap, redirect limits and a per-workspace concurrency bound. Contributed by @renebohne in #332 and #340.

**LG webOS player.** An installed shell around the web player, so a webOS signage panel is a first
class display alongside Android, Tizen, BrightSign and the browser.

**Embedded renderer: multi-zone layouts.** The e-paper and microcontroller path can now render a
full layout, not just a single item, compositing zones natively with Jimp where every zone is an
image and falling back to a browser render otherwise. Contributed by @renebohne in #331 and #339.

@renebohne authored 22 of the 40 commits in this release.

### Fixed

**Samsung Tizen panels black-screened on 2.0.x (#330).** A content security policy added in 2.0.0
blocked the player's own scripts on Tizen 5.0. The panel installed the app, the shell stayed
responsive, and nothing rendered, with nothing in any log. Proven on hardware by a control build.
The policy is removed rather than corrected: it also omitted the `file:` scheme from `img-src` and
`media-src`, so a corrected script policy would have booted the app and then black-screened it again
on any cached media. The reasoning that justified the policy, and what would have to be measured on
a panel before one is ever added back, is recorded in `tizen/config.xml`.

**Playback froze mid-playlist on some Android TV chipsets (#333).** With group sync on, the player
warms the next clip on a second decoder six seconds before each boundary. Where the chipset allows
only one decoder, that reclaimed the one already playing: the picture held and the playlist never
advanced. The stall watchdog did fire, but reported through the path a video uses when it ends
normally, which a synced group deliberately ignores. A stalled or errored video is now a fault
distinct from a normal finish, a failed warm-up is no longer promoted at the boundary, and a clip
that faults on every attempt is held rather than looped.

**Screen background colour never reached the player (#336).** The query that builds the device
payload lists its columns explicitly and the colour added in 2.0.7 was never added to the list, so
every push carried no colour and players kept their default black. Two places that painted their own
black over it, the letterbox around a fullscreen video and the frame around a widget, are fixed with
it.

**Android displays reinstalled the same build forever (#341).** The OTA check advertised the
server's own version rather than the version of the APK it would serve. A server whose mounted APK
is older offers an update, Android accepts the download as a same-version reinstall, and the display
returns on the old version to be offered again. Two field displays did this 493 times over five
days with nothing failing anywhere. The server now reads `versionName` out of the APK itself, so it
cannot advertise a version it does not hold, and the update-check breaker gained a progress axis:
the same target offered repeatedly to a display that never moves stops being offered. This is the
skip-after-N that #144 identified and left out.

**The SSSP manifest reported the .wgt size in bytes (#329).** Samsung expects kilobytes, and the
mismatch failed the install with a message that named neither.

**Raspberry Pi kiosk installs ran two launchers.** Each supervised the other's browser, so a
restart left an orphaned renderer holding the display. One launcher per install now, supervising
itself.

### Also

Slide decks, playlists, layouts and widgets all record history whether or not approval is enabled.
The embedded renderer reads the published snapshot rather than live playlist rows, so an e-paper
panel no longer shows a draft. `pinnedLookup` handles `options.all` for modern Node request paths.

## 2.0.7

### Fixed — 2.0.6 broke the dashboard for everyone

`frontend/js/views/schedule.js` shipped with its new recurrence block inserted INSIDE an
unterminated `import {`, so the file was a syntax error. `app.js` imports that module statically,
which means the failure was never confined to the Schedule view: the whole dashboard module graph
stopped evaluating, and every page rendered blank and reported "Disconnected". The player and the
API were unaffected — screens carried on showing their playlists throughout — but nobody could
open the dashboard to see that.

The fix is a reordering; not a line of the recurrence logic changed.

Nothing in this repo had ever parsed browser code. The server has its own tests and CI lints
`docs/openapi.yaml`, but `frontend/` was only ever read by a browser, so a file that could not be
parsed at all passed every gate we had. `test/frontend-parses.test.js` now parses every `.js` under
`frontend/` and `tizen/` — accepting module or classic-script syntax, since the tree holds both —
and asserts the static-import property that made this fatal rather than local.

### Fixed — the dashboard no longer probes for a mesh it was told it does not have (#329)

The mesh routers mount conditionally, and the client discovered whether they existed by calling them
and reading the 404: `/mesh/capabilities` then `/mesh/nodes` on every sidebar render, `/mesh/orgs`
on every `/me` refresh, and `/mesh/alerts` and `/mesh/uptime` whenever those views opened. On an
install with no mesh — very nearly all of them — that is a steady trickle of 404s in the console for
a question the server settled at boot.

`/api/auth/me` now carries `mesh: { enroll, hub }`, recorded where the mount decision is actually
made, mirroring the existing `hide_billing` flag. The two are separate because the routes are: the
Servers nav turns on `enroll` (either half of a mesh), while the aggregate reads live in the hub
router and turn on `hub`.

An absent flag means UNKNOWN, not off. A server older than this field, or a user cached before it,
falls through to the original probe-and-catch path, so an older install still lights up its Servers
section correctly rather than silently hiding it.

## 2.0.6

### Added — e-paper and microcontroller displays

`/api/embedded/render` pre-renders whatever a screen should be showing into a device-native image, so
a panel with no browser and no Android on it can still be a ScreenTinker display. Server-side resize
and Floyd-Steinberg or Atkinson dithering, output as a packed 1-bit bitstream (48 KB for an 800x480
e-paper), BMP, JPEG or PNG. Contributed by @renebohne in #322 and tested against a Seeed Studio
reTerminal Sticky.

The interesting part for a battery device is what it does NOT send. An ETag on every render means a
panel that wakes, asks, and finds nothing has changed gets a 304 with no body and goes straight back
to sleep, and `X-ST-Expires-In` tells it how long that sleep can be. A playlist cursor comes back in
the same headers, so the device needs no state of its own beyond a token.

Pairing is by six-digit code, generated by the SERVER with a CSPRNG. The device asks for a code and
displays what it is given rather than choosing one, which is what stops somebody registering codes
and waiting for an operator to type one they already own. `pair/status` hands back the device token
only to the caller holding the `claim_secret` issued at registration, and both routes sit behind the
existing pairing lockout.

The renderer needs `puppeteer-core` and a browser ONLY for widgets and slides; images render natively
through Jimp with neither installed. Nothing is a hard dependency: with no browser present the server
boots and the image path works, and a widget render answers `BROWSER_NOT_FOUND` rather than failing.
It is off by default in the shipped image, which carries no browser.

### Added — upload your own transition shader (#320)

`shared/Transitions/` is deliberately a first-party set: every shipped shader written from scratch
and stamped MIT, so `docs/licensing.md` can make a flat claim with no per-effect conditions. An
operator's own shader is their content and their licence, so it is stored per workspace and never
enters the shipped library, the manifest, or a release.

Delivery turned out to be much smaller than expected, and the reason is worth recording: every player
already resolves a shader as an id to a GLSL string. The web player and Tizen read the same
`window.__TRANSITION_SHADERS` global, and Android has one reader with one caller. So the sources
travel WITH the playlist, keyed by ids the items already reference, and each player merges them into
the lookup it has. No new endpoint, no download, no cache to invalidate, and Tizen needs no `.wgt`
rebuild or re-signing. Only shaders a playlist actually references are sent.

Validation is structural rather than a compile, deliberately. The only honest way to know GLSL is
valid is to link it against a real GL context, and putting that on the upload path makes a browser a
server dependency, the exact thing #322 spends its effort making optional. So: the renderer's entry
point must be present, no preprocessor directives, 64 KB, at most eight parameters. A shader that
passes those and is still broken fails the way an unknown one already does, which is a hard cut.

An upload cannot shadow a built-in: ids are prefixed `custom-`, the resolver consults the shipped
manifest first, and the Android side refuses to hold an id without that prefix. The cap is per
ORGANISATION, not per workspace, because workspaces are cheap to create and a per-workspace limit is
therefore not a limit.

### Added — a plain Crossfade, and it is the default for a new transition widget

The transition library shipped fourteen effects and every one was a set piece: CRT Collapse,
Datamosh, Film Advance, Van Eck. There was no plain dissolve, so a playlist that just wanted slides
to melt into each other had to choose between a hard cut and a glitch. Contributed by @rolbk in #315.

The argument for taking it, which was theirs and was right: a dissolve is not a fifteenth effect, it
is the default transition in every signage product and the one most operators will ever use. "Upload
your own shader" is the answer for genuinely custom effects, not for the one everybody expects out of
the box. Nobody should have to write GLSL to get a fade between two slides. `Crossfade` therefore
sorts first in the manifest and is what a new transition widget previews, and the file sort is
case-insensitive so that ordering cannot drift back on a later filename.

Two parameters, both 0..1: `ease` (default 1) applies a smoothstep to the linear `progress` every
player drives, so the dissolve is slow-in and slow-out; `dipToBlack` (default 0) blends toward a
fade through black. At progress 0 the output is exactly the outgoing frame and at 1 exactly the
incoming one, so the mounted element underneath matches the last wipe frame with no seam.

No new build step: a `.glsl` flows through the generators that already exist, and the checked-in
`manifest.json` and `tizen/js/transitions.js` were regenerated with it.


### Added — the Android player runs on Android 6.0 (#328)

`minSdk` drops from 24 to 23, so the APK installs on Android 6.0 boxes and older tablets that could
otherwise only run the web player in a browser, and Firefox 143 was the last browser release for
that OS. Contributed by @rolbk.

Three API-24 call sites are guarded rather than dropped: EXIF orientation for remote images reads
through a temp file below N, remote tap and swipe fall back to in-app view dispatch where gesture
dispatch is unavailable, and the network callback registers for any network instead of the default
one. At `minSdk` 23 the Gradle plugin emits the v1 signature itself, which Android 6 needs to install
at all; `resignReleaseV1` stays as a backstop, and a signed build was checked to still carry v1, v2
and v3 so MDM-managed signage keeps the JAR signature it depends on.

### Added — specific days of the week on a schedule (#327)

The scheduler has always understood `BYDAY`, evaluated against the DEVICE's local day of week, and
`recurrence_end` has always been stored and honoured by both the scheduler and the calendar. Neither
was reachable: the form offered four fixed presets, so weekdays and weekends were expressible and
"Mon, Wed, Fri" was not, and a repeat could never be given an end date. Both are on the form now, and
editing a schedule whose days are not a preset shows the days it actually uses.

### Added — a background colour per screen (#325)

The letterbox behind content that does not fill the frame was `#000` in the player's stylesheet, so a
white-background image sat in a black surround and looked like a fault. It is a per-device setting
now, following the route `orientation` already takes. Unset means the player's own default, so every
existing screen keeps exactly the black it has, and the reset control clears back to unset rather
than pinning the screen to black. Hex only, validated at the API and again in the player, because the
value reaches an inline style.

### Fixed — a clock widget could not hide its seconds, and was always English (#323)

`second:'2-digit'` was unconditional, so a clock widget could only ever be HH:MM:SS, while the
Designer's clock element has had a seconds checkbox all along. There is a setting now, defaulting to
on so existing widgets are unchanged. The clock was also formatted with a hardcoded `en-US`, so a
Spanish operator got English weekday and month names on a screen whose dashboard, timezone and
audience were all Spanish. A blank locale now means the screen's own locale rather than English,
which is what the Slides clock has always done.


### Fixed — the weather widget ignored its own size setting (#324)

Only the temperature scaled with `font_size`; the location, description and icon were pinned at 18px,
16px and 64px. In a small zone the icon alone is 64px whatever the space, so the content overflowed
and the widget grew a scrollbar, reported precisely as "the font size does change, but nothing
else". No Fit setting could help, because Fit places the widget's output rather than laying it out.
All four sizes derive from one base now and the widget clips rather than scrolls. A side-by-side
layout and an optional city line come with it, and the condition text can arrive in the operator's
language instead of always English.

### Fixed — Android portrait wipes were fitted to the unrotated display (#326)

The Android half of the fault fixed in the web player for 2.0.5. MainActivity transposes the stage's
layout params before rotating it, and a View's rotation does not change its layout bounds, so on a
1920x1080 panel set to portrait the stage is laid out 1080x1920 while `displayMetrics` still reports
1920x1080. Every wipe was fitted to the latter. `transitionView` is `MATCH_PARENT` inside that same
rotated root, so its own measured size is the stage box, which is what the wipe uses now.

⚠️ NOT VERIFIED ON HARDWARE. The unit tests do not exercise `runWipe` and no portrait Android panel
was available. The signature to look for is the picture visibly changing shape for the length of the
transition, on every effect rather than one.

### Changed — CI installs the way production does

The smoke job booted the server and checked its version, but installed with `npm ci` and let
`DATA_DIR` default. Both quietly made it unable to see the two failures it most needed to catch. A
devDependency required at load time booted fine here and crashed for every self-hoster, which is
exactly what #322 arrived doing. And `DATA_DIR` defaults to `server/`, which is also where a module
inventing its own uploads path would guess, so a wrong guess and the right answer were the same
directory, which is why an uploads-path bug in #322 was invisible until it was reproduced by hand.

It now installs `--omit=dev` as `upgrade.sh` and the Dockerfile do, boots with `DATA_DIR` outside the
checkout as the image does, and asserts three things this project has been bitten by: release notes
present and matching VERSION, every router answering 401 rather than 404, and the database landing
under `DATA_DIR` with no stray `.db` files in the checkout.

### Changed — llms.txt

There was no `llms.txt`, and the SPA catch-all answered 200 with the dashboard shell for it, so an
audit read a missing file as a malformed one. Added with an H1, a summary and linked sections, every
internal link checked against a file on disk.

### Changed — the Tizen bundle byte-identity guard is gone

It arrived with #315 and it was a fair catch: the `#BS-UMD` guard reads the checked-in
`tizen/js/transitions.js`, so a copy that has drifted from the bundler is one that guard is silently
not guarding, and it had drifted. Requiring a regeneration commit after every shader change is the
wrong fix. The cleaner answer is to stop committing that file at all, since `build-wgt.sh`
regenerates it on every build, and point the existing guard at `bundle()` instead.

### Upgrading

One new column (`devices.background_color`) and one new table (`custom_shaders`), both added by the
usual migration on first boot. Nothing to run by hand and nothing to undo: an instance that never
sets a background colour or uploads a shader behaves exactly as it did before.

**The Android APK changes for every screen.** `minSdk` drops to 23, so `versionCode` moves and every
Android display takes the update at its next check. The player also gains the portrait wipe fix,
which is the one change in this release that has not been confirmed on hardware. Worth watching a
portrait Android screen through a transition before rolling the APK widely.

**The embedded renderer is off unless you turn it on.** It needs `puppeteer-core` and a browser for
widget and slide rendering, and the shipped image carries neither. Image rendering works without
them. If you want the full path: `npm i puppeteer-core` in `server/` and set `CHROME_PATH`.

**Custom transitions are capped per organisation**, not per workspace, and the cap is a flat 50 rather
than plan-derived. If you want it to follow the plan, `organizations.plan_id` is the hook.


## 2.0.5

### Fixed — every wipe on a portrait panel was drawn in landscape

A portrait screen rotates `#playerContainer` with a CSS transform, and a transform does not move the
layout box: `clientWidth`/`clientHeight` are the box the image is fitted into, while
`getBoundingClientRect()` is the rotated envelope. On a portrait panel those are each other's
transposes. The GL wipe fitted both frames into the envelope and painted them on a fixed, unrotated
overlay, so the picture jumped to 1.8x at the start of every transition and back at the end, on all
fourteen effects. Measured across the boundary with grid slides: 5 dB PSNR, where a 4 px shift
scores 19 dB. The wipe now takes the stage's own box and its computed placement, which is the
landscape case unchanged and the portrait case turned exactly as the stage is. A stage with no box
hard-cuts instead of running a 2x2 wipe fabricated from a 0x0 rect. Reported and fixed by
@rolbk in #315; the accompanying report notes Android's `MediaPlayerManager.runWipe` has the same
fault, which is not fixed here.

### Fixed — a clock widget's timezone was checked for its spelling, not its existence (#316)

`safeTimezone` tested the value against a character class, which answers neither question a timezone
field has. A Spanish operator hit both halves in one sitting: `España` failed the character class and
was silently replaced with UTC, so the clock ran two hours behind with nothing saying why, while
`Spain` and `GMT+2` passed it, are not zones, and made `toLocaleTimeString` throw inside the
generated widget script — so the clock rendered nothing at all. Intl decides now, at save time, on
both create and update, with a message naming the right format. The render-time fallback stays for
configs already stored, since a wrong clock beats a blank one, but nothing new can reach it. The
dashboard field is backed by the browser's own zone list.

### Fixed — the layout editor dragged a square it had just destroyed (#316)

The zone mousedown handler sets the selection and calls `renderZones()`, which removes every
`.zone-el` and builds them again. From that point the element the handler closed over is detached, so
dragging updated `z.x_percent` but painted onto an orphan: nothing moved under the pointer and the
zone jumped to its new position at the next render, which is to say the next time the operator
clicked. Reported identically in Chrome and Firefox, which is what a DOM bug looks like rather than
an input one.

### Fixed — uploads were capped at 20 files, and the refusal said nothing (#317)

Somebody uploading 160 photos from a company party got an error with no number in it and worked out
by trial that sixteen at a time went through. Two faults: the per-request cap was 20, and no
`MulterError` was ever handled, so exceeding it surfaced as a bare unhandled error. An oversized
single file had the same missing handler. The cap is higher and stated when hit, and the dashboard
now chunks a large selection, reports progress across the whole selection rather than 0-100% per
batch, and on a mid-way failure says how many files already landed.

### Fixed — a signup was never recorded as a login

`last_login` had one writer, called from the two interactive login finishers. `POST /api/auth/register`
issues a session immediately and was never stamped, so anyone who signed up and kept using that
session read as "never logged in" for as long as the account existed. On the hosted instance that was
132 of 349 accounts, 43 of them with real authenticated activity. The column feeds admin views and
was about to be used to select accounts for deletion, so this was one query away from removing live
customers. `scripts/backfill-last-login.js` repairs existing rows from each user's most recent
activity, and deliberately leaves users with no activity NULL: `activity_log` is not retained for the
life of an instance, so for older accounts there is no evidence either way.

### Fixed — the update check could only see the first 100 container tags

GHCR returns 100 tags and a `Link: rel="next"` header, and the check read page one and stopped. Page
one is in push order, so it ended wherever the project was 100 tags ago, and the highest semver tag
visible was 1.9.40 — permanently, drifting further behind with every release. Every self-hosted
instance was therefore told 1.9.40 was current: nobody on 1.9.x was ever offered 2.x, and instances
already on 2.x were told they were ahead of the latest release. Nothing errored, which is why it went
unnoticed. The walk now follows the next link, bounded at 20 pages, and a later page failing still
uses the tags already gathered.

### Added — many playlist items at once, and a whole-playlist sort (#318, #319)

`POST /playlists/:id/items/bulk` takes a list of content ids and inserts them in one transaction.
Content only: widgets and child playlists are singular things placed deliberately, and the nesting
rules on the single-item route exist to be reasoned about one at a time. Partial success is the
design — refusing 160 photos because one expired last week is an obstacle, but silently dropping it
is worse, since the published snapshot filters expired content and the operator would publish a
shorter playlist with nothing saying so. Valid rows go in, refused ones come back itemised.

Sorting is computed in the dashboard and sent to the existing reorder route, so the server learns
nothing about sort modes and the result is ordinary `sort_order` values: the operator can still drag
afterwards. Widgets and nested playlists have no filename or duration of their own, so they keep
their relative order and settle after the content. The picker sorts and multi-selects too, and adds
in the order shown rather than the order ticked.

### Changed — the site had no page for someone searching "hosted"

Titles and meta descriptions across `guides/`, `compare/` and `integrations/` ran 61-79 and 159-247
characters and truncated in results; sixteen titles and eighteen descriptions are now inside 60 and
155, with `og:*` and `twitter:*` updated alongside. `cloud-digital-signage.html` is new: the site
ranked for hosted queries and converted none of them, because every snippet said self-hosted, free
and open source, and the page that answered those searchers did not exist. It states outright that
the software is identical, MIT licensed, and that self-hosting is free and stays free, and carries a
real "should you self-host instead?" section.

The Samsung guide gets a content fix rather than a metadata one: it sells the URL Launcher path,
which is exactly the path that fails on older sets, so it was recruiting the people who then arrive
in support with a Connect button that does nothing. A "Which Samsung TVs work" section now states the
2022-and-newer floor before the setup steps and sends older sets to the Android TV or Raspberry Pi
guides.

### Upgrading

No schema changes and no configuration changes. The portrait wipe fix is in the web player, which
the server serves, so upgrading the server delivers it — no APK or `.wgt` rebuild is required for it.
`scripts/backfill-last-login.js` is optional and dry-run by default; run it with `--apply` if you
report on `last_login`.

## 2.0.4

Five things, and three of them are the same shape: a server refusing a player and the player never
coming back. Two were introduced by 2.0.1 and found by deploying it and looking at what it did.

### Fixed — a screen could sit on "Waiting for content" with everything it needed already cached (#314)

Reported from a fleet: after an OTA the panel sat on the waiting screen indefinitely, with all media
cached and a playlist assigned, and toggling the playlist assignment in the dashboard fixed it
instantly. That workaround is the tell. It is a server-initiated push, the one route into a player
that does not go through register.

**The backoff window slid forward for ever.** Every retry INSIDE the window recomputed its own end
from the moment of the retry, so a player reconnecting on its own timer pushed its release further
away and never got back in. Measured on a running server: still refused after 70 seconds of complete
silence, having been told to retry after 60. Because a throttled register returns before the playlist
is sent, "never got back in" is a dark screen. Retries inside the window now report the time
remaining and nothing more; a device that genuinely storms is still caught, and still escalates, on
the rate path the moment the window expires.

**And nobody was listening.** Three separate gates refuse a register and all three announce it with
`device:throttled`, which no player implemented: not Android, not the web player, not Tizen, not
BrightSign. The server asked for a pause and the client came straight back on its one-second timer,
re-tripping the window it was waiting out. The web player (and so BrightSign) and Android now honour
the server's number, clamped at both ends so a missing value cannot strand a screen and a zero cannot
turn the reconnect into a busy loop.

**Android could also read a full cache as an empty one.** Readiness asked whether the cached copy
carried the revision the playlist asked for, and an asset cached by a build from before content
revisions existed has no revision to compare, so it could never answer yes. A panel whose disk was
full of playable media therefore waited for content it already had. Playback now prefers confirmed
content exactly as before and falls back to "we have bytes for this" only when nothing anywhere
passes that bar, so a replaced asset still reaches the screen the moment it lands.

### Fixed — a deferred boot stranded every web and Tizen player it refused

2.0.1 added a hold that keeps players off a server while it drains stranded plays. It refused them in
Socket.IO namespace middleware, and a v4 client treats that as a denial rather than a fault: it stops
reconnecting, fires no disconnect event, and ignores its own retry settings. The web player arms its
reconnect supervisor from the disconnect handler and Tizen's watchdog waits on a connected socket, so
both sat on "Connection failed: maintenance" until somebody power-cycled the panel. Android survived
on an unrelated backstop.

Which made the feature worse than the stampede it prevents, on exactly the kind of install it was
written for. The unit test could not see it because it connected with reconnection disabled, and the
assertion it did make required the broken behaviour.

The socket is now accepted and then refused, using the same `device:throttled` the other refusal
gates use, carrying how long to wait. A client that honours it waits and returns; a client that
ignores it still gets an ordinary disconnect, which every player already supervises. Verified with 70
simulated panels against a boot carrying 400,001 stranded plays: 67 were refused, and all 70
recovered on their own.

### Fixed — the most expensive thing the server did, it did on every play

`closeStrandedPlays` repairs rows left open when a play's end was lost. It ran on every `play_start`.
It is a correlated self-join of the play log against itself plus a join to content, grouped per row,
across the device's whole history: measured against a copy of a real fleet database (3.1 million
rows, 2.7 million on the busiest device) at **362ms, and 355ms when there was nothing to close**. The
full price is paid whether or not it finds anything.

At roughly one play per second across a 78-panel site that is a ~150ms synchronous block about once a
second, permanently. A 60-second CPU profile from the affected server put **27.1% of all wall time**
inside this one call, which is the entire explanation for a loop whose median sat at the measurement
floor while its 99th percentile sat at 130-165ms. It is also why moving that customer to faster
storage fixed their baseline and left the spikes untouched: the cost is CPU, not disk.

A lost play end comes from a session ending abruptly, so the evidence for one is the FIRST play of a
NEW connection. Inside a live session every end arrives normally and there is nothing to repair. The
sweep is now armed per connection and disarmed once it runs. The repair itself is unchanged, including
the same-zone rule and the per-row ceiling that stops a 20-second clip being credited with hours.

### Fixed — an enrolment key could be minted by a token that should not have one

2.0.3 stopped an API token READING a display's enrolment key, because that key lets its holder be that
screen. The routes that MINT and REVOKE one were left on the default gate, where anything that is not
a read needs only write scope, which handed the same power back through another door. Both now require
full scope, the same as the trigger secret.

Separately, the notification sent when a display is created was broadcasting the raw device row to
every member of the workspace with only the device token removed, so the settings PIN, the trigger
secret and the enrolment key went to everyone regardless of role. It now goes through the same
sanitiser the device list uses.

### Added — server diagnostics in platform admin

Diagnosing a slow install meant sending a customer a shell script and talking them through running it
as root on their production server. Everything it collected was already being recorded: the event loop
writes its own timings every second, and one affected server held 205,866 rows of exactly the history
we had spent an afternoon reconstructing by hand.

Platform admin now has three read-outs: the instance shape (table sizes, payload sizes, play-log depth
and its indexes), the loop-lag history including a daily trend, and an on-demand CPU profile. The
daily trend is the one that matters, because a step change on a date turns "why is this server slow"
into "what happened on the 14th".

⚠️ The profile runs in-process, so no debug port is ever opened. The alternative was the recipe we
were about to hand a customer: signal the process to open the V8 inspector, attach, capture, and hope
somebody remembers to close it. Same data, nothing listening, nothing left behind. One at a time,
bounded, and audited. It returns counts, timings and function names; no playlist content, no media,
no credentials.

### Fixed — the landing page had not caught up with 2.0

BrightSign was missing from a page that lists supported platforms, despite running the same player as
every browser and being able to host the server itself. The "Content Designer" card advertised the
feature that is deprecating rather than Slides, which replaced it, and there was nothing about
triggers or workspaces.

### Upgrading

Nothing to do. No schema change, no configuration change. Players pick up the throttle handling when
they next update; the server-side fixes apply to every player already in the field, including ones
that will never be updated.

## 2.0.3

### Fixed — an API token could read a display's enrolment key

The enrolment key added in 2.0.1 was withheld from the device list, which is the rule that governs
`settings_pin`: one consumer, so do not hand it to every member on every dashboard load. It was not
withheld from an API token, and that is the rule that governs `trigger_secret` — `GET
/api/devices/:id` has no scope gate, so a READ-scoped integration token could read the key off the
detail response.

The key is the stronger of the two credentials. The trigger secret lets its holder push content to a
screen; the enrolment key lets its holder BE the screen — register as that display, take its
playlist and its commands, and report as it. So it now sits behind the same gate, and the helper is
named for the category rather than for one member of it.

Scope, honestly: enrolment keys are opt-in and only exist on displays somebody deliberately made a
web player for, and an API token is already a workspace credential. This narrows an exposure inside
an authenticated surface; it is not a path from the outside.

A dashboard session still reads the key, because the operator has to be able to copy the player URL.

## 2.0.2

### Fixed — the "what's new" panel was empty in every container

2.0.1 added the panel that tells you what changed after an upgrade, and did not ship the file it
reads. `release-notes.json` lives at the repo root; the Dockerfile copies the root files it needs one
by one and this one was never added, so `/api/release-notes` answered with nothing on every
containerised install. Everything passed on the way out — the unit tests read the file out of the
source tree, where it was present the whole time. Found by deploying it and looking, which is the
expensive way to find it.

The Dockerfile now copies it, and a test reads every repo-root path the server code resolves at
runtime and asserts the image ships each one, so the next root file is caught the day somebody adds
the read rather than on a deploy.

Nothing else changed. If your 2.0.1 install is otherwise behaving, this only affects that panel.

## 2.0.1

Two things the field found in 2.0.0. Neither is a new feature; both are places where the product
made someone do work it should have done itself.

### Added — slides can talk, and a deck can have music under it

A slide can carry a **voiceover**, and a deck can carry one **background music** track that plays
continuously underneath the whole thing. **Audio files can now be uploaded** — mp3, m4a, wav, ogg
and flac — which the content library previously refused outright.

The interesting part is where the audio lives, because the obvious answer is wrong twice. A slide is
a widget in an iframe, and a deck publishes as one widget per slide plus a playlist — so a looping
track inside a slide would restart on every advance, which is the one thing a bed must not do. Audio
in there would also be invisible to the rule that decides which zone owns the sound, and to the
per-item mute, the wall-follower rule and the browser's autoplay gesture — the same reason a slide's
background video has always been unconditionally silent.

So neither track is rendered into the slide. The player owns both elements: the voiceover for as
long as its item is up, the bed across items that name the same track. Publish stamps one track id
across every slide in the deck, and the player leaves a playing bed alone when the id has not
changed — compared by id rather than URL, because replacing an audio file keeps the id and changes
the path. The bed is stored once, on the deck, so two slides can never disagree about it.

Both tracks play on **every player**, not just a browser tab: the web player, Tizen, BrightSign and
Android each own the two elements themselves, with the same rule in all four — the bed is keyed on
its track id and a matching id is left completely alone, never re-prepared and never restarted. On
Android that is two ExoPlayer instances of its own, deliberately not the one that owns the video
surface, whose lifetime ends with every item. A panel that has not updated declares no support and
the dashboard stops offering a deck with a voiceover to a screen that cannot say it.

A voiceover longer than its slide's dwell is now flagged in the editor, exactly like motion that
outlives its dwell has been since decks shipped — the slide changes mid-sentence otherwise.

Screens stay silent by default. Audio still goes through the same mute decision as everything else,
which on a signage panel with no user gesture means muted.

### Added — a web player that survives a host with no storage (#313)

Reported by someone driving vMix signage from a browser input. A vMix browser input deletes its
entire browser profile when vMix closes — vMix's own staff say so on their forum — so localStorage,
cookies and IndexedDB all go together and the player comes back knowing nothing. A player with no
identity pairs as a NEW display, so every restart of the production PC left another dead screen in
the dashboard.

Add Display now has a checkbox — *"This player can't stay paired"* — which creates the display
from the dashboard and hands back a **web player URL**: `…/player?k=…`. There is no code to type,
because there is no player yet to show one. The key in that URL identifies the screen, so a player
with nothing else comes back as the display it was rather than as a stranger, and the URL is always
available afterwards on that display's **Web player** tab.

**Nothing gets one of these unless it is asked for.** Ordinary pairing does not mint a key, the
register path never creates one, and the tab only appears on a display that actually has one — so
every display added the usual way is exactly as it was.

- **It is a separate credential, not the device token.** The token authenticates every message and
  cannot be changed without re-pairing the screen. This does one thing — names a display and proves
  you may be it — and an operator can roll it from the display's page and paste a new URL without
  touching the screen. Same reach while it is secret; a completely different recovery when it is not.
- **It is an exchange at the door.** The key is turned into the display's id and token in the first
  lines of the register handler, so the blocked gate, the flap limiter, the token check and the
  reconnect path all run exactly as they always did. A parallel authentication path would have been
  a parallel set of bugs.
- **A key that resolves to nothing is refused, never fallen through.** Dropping to the pairing path
  would provision a new row — and a storage-less player would do that on every restart, which is
  the failure being fixed.
- Offered only on web players, never handed out in a device list response, and counted against the
  same per-IP lockout that guards pairing codes.

Onboarding is unchanged: pair the screen the way you always did, then take its URL from the display
page and paste that into vMix.

### Fixed — a slide was a different composition on every screen shape

A slide is laid out in percentages and in units relative to the stage, so **the stage's aspect is
the composition**. The renderer handed the stage whatever box the panel had, which meant a deck
designed at 16:9 became a different slide on anything else: a background set to cover was cropped
about a fifth off each side, headlines ran past the edges, and the eyebrow could sit off-screen
entirely. Found on a 2560x1800 Android panel, where the whole slide was one background image and a
fifth of it was simply missing.

The stage is now fitted to the shape the deck was authored in and centred, with the surrounding
frame painted black — so the slide is the same composition on a 16:9 panel, an ultrawide, a portrait
screen or inside a zone. The deck's shape is stamped onto every published slide at publish time,
the same way the music bed's id is, so nothing downstream has to ask the deck anything. A deck
published before this carries no shape and is treated as 16:9, which is the editor's default and
what those decks were laid out in.

⚠️ **The fitting is done in script, and that is the load-bearing half.** Container query units
shipped in Chrome 105, and a lot of signage hardware still runs an Android WebView from 2021 — where
every type size on a slide was an invalid declaration the engine threw away, so those panels have
never rendered a slide at the authored size. The oversized, clipped text people were seeing there
was the browser's default size being auto-inflated, not a layout bug. The fitter converts those
units to pixels against the fitted stage, reading the number out of the element's style attribute
rather than the CSSOM — on an engine that rejected the declaration the CSSOM has nothing left to
read. Three CSS-only versions of this were tried first and abandoned; the note in
`server/test/slide-render.test.js` records why, so nobody rebuilds one. If the script cannot run,
the stage falls back to the full box and the slide renders exactly as it did before — degraded,
never blank.

### Fixed — a 2.0.0 first boot could be flattened by its own fleet

Reported from a 73-device install on a Synology DS225+ over spinning SATA, upgrading 1.9.39 to
2.0.0. Migrations and the playlist-source backfill were fine. What was not:

- **The `play_logs` index build printed nothing for over five minutes.** It sat in uninterruptible
  disk sleep, which from outside is indistinguishable from a hang — and the natural response to a
  hang is to kill it, which is the one thing that must not happen during a migration. The build now
  logs an estimated row count and a warning before it starts, and its duration afterwards. There is
  deliberately no progress *during* it: `db.exec` is one synchronous call and nothing else in the
  process can run until it returns, so the honest options are a line either side or silence.
- **All 73 players reconnected at once and HTTP was unreachable for about twenty minutes**, even
  though the WebSocket layer was accepting. The #142 shed was working exactly as designed and could
  not help — nothing was misbehaving, there were simply 73 well-behaved players arriving together
  while the stranded-play sweep was still draining. Setting `SCREENTINKER_DEFER_PLAYERS=1` (and, by
  default, the first boot after a migration that touched plays) now refuses players with a 503
  until the sweep reports idle. `/api/status` keeps answering 200 with a `maintenance` block saying
  why — failing a healthcheck mid-maintenance is how a slow boot becomes a restart loop — and the
  dashboard is untouched, so an operator can watch the drain rather than being locked out with the
  fleet. It always lifts: when the sweep drains, or after 30 minutes, whichever comes first.
  This is the reporter's own workaround (stop nginx → let maintenance finish → start nginx) made
  into something nobody has to know.
- **The stranded sweep now logs every batch** — `batch i/n closed=X remaining=Y duration=Z` — and
  raises to warn past two seconds, so slow storage is visible in the same stream as the shed lines.
  On the reported hardware each batch held the loop for one to two seconds and nothing said so.

The batch size was already right; it has not changed.

**The "36,096 stranded plays" figure in the 2.0.0 notes was the investigation set, not the
universe.** That was one database's open rows. This install had **494,000**. Wording corrected in
the entries below.

### Added — onboarding can put a playlist on the screen before you walk away

The wizard ended when a display existed, congratulated you, and left the screen blank; assigning
something was a separate hunt through Playlists that nothing in the wizard mentioned. Raised by a
vendor running Juuno alongside this, and it is a fair hit.

The last step now asks "What should this screen play?" and offers the playlists the workspace
already has. It writes through the same endpoint the Displays picker uses, so the assignment is a
real per-screen override rather than something the inheritance resolver quietly undoes later.
Skipping it behaves exactly as before — the wizard never blocks on it. Nothing new is created and
no new kind of playlist exists.

### Fixed — onboarding said content was playing when the screen was blank

Found while adding the step above, and it is the more serious half. Adding an item to a playlist
marks that playlist a draft, and a player's payload is built from the published snapshot with no
fallback to the live items — so a playlist that has never been published sends the screen an empty
list.

The wizard's upload step created the display's playlist, added the clip, said "Content uploaded and
assigned!", and finished on "Your display is paired and content is playing!" — with nothing on the
screen and nothing anywhere saying a publish was still owed. The Displays page at least shows a
Publish button and a draft marker; onboarding showed neither.

It now publishes what it assigns, so the wizard's claim is true. Choosing an existing playlist on
the last step publishes it too, but ONLY if it has never been published — one that already has a
snapshot may carry draft edits somebody is midway through, and pushing those to every screen using
it is not a setup wizard's decision to make.

### Fixed — the getting-started checklist was a dead end

It lived only on the dashboard, so following one of its own steps lost it: click "Add some
content", land on the Content Library, and the thing that sent you there is gone — no step, no
progress, nothing naming what you were in the middle of.

Worse, its buttons did nothing once you arrived. Only step 1 carried an in-page action; the rest
fell back to setting the location hash, which is a no-op when it is already the page you are on. So
on Playlists, the checklist's "New playlist" button sat there doing nothing while the page's own
New Playlist button opened the dialog.

The checklist now appears on every page its steps link to — including the two it hands you off to
mid-flow: the page for a playlist you just created, and the screen's own page where the last step
sends you — and every step acts in place: "Add content" opens
the file picker, "New playlist" opens the same dialog the page's own button does, and "Assign"
opens the display's page. Where a step means something different from where you are standing, it
says so and does that instead: inside an empty playlist it reads "Add content" and fills that
playlist, and on a screen's own page it reads "Choose playlist", opens the Playlist tab the picker
is hidden behind, and puts the cursor in it. One shared
mount rather than a copy per view, and a test derives the affected pages from the steps themselves,
so adding a step that points somewhere new fails until that page handles it.

Assigning a playlist to a screen no longer counts as finished until that playlist is **published**.
It used to tick on the assignment alone, so "Get your first screen live" reported 4 of 4 while the
display sat dark — and the banner that explains why ("Devices will show nothing until you publish")
was not even rendered: it is built from the device's playlist status at page-render time, and
assigning only repainted the item list. So it appeared on the next full page load, which is also
when a completed checklist disappears, making it look as though the warning only showed up once the
checklist got out of the way. The page now re-renders after an assign, so the warning and the
outstanding step are on screen together. A layout with no playlist stopped counting too — there is
nothing to put in its zones.

And an empty playlist no longer ticks "Put content in a playlist". It used to count the moment one
existed — which is what step 3's own button produces — so the checklist marked itself done and sent
the user on to "Send it to the screen" with nothing in it. That puts a blank playlist on a display,
which is the same failure as the onboarding publish bug reached from a different direction.

### Added — the app says what changed after an upgrade

Until now an upgrade was invisible from inside the product. The admin page could tell you a newer
version existed and offer to install it, the nav grew a badge, Settings showed a number — and
nothing anywhere said what you got.

A "What's new" panel now appears on the dashboard the first time you sign in after the running
version changes, with a few plain-language lines about what is different. It is a panel in the
page, not a dialog in the way, and it is dismissed per version rather than once and forever, so
the next release is announced too. The full list, including older versions, lives under
Settings → About.

The notes are written by hand for each release (`release-notes.json`) rather than generated from
this changelog. This file is for whoever touches the code next; that one is for someone who wants
to know whether anything they do has changed.

### Upgrading

An ordinary upgrade. If this instance runs 50 or more players on spinning storage and is coming
from 1.9, read
[Upgrading 1.9 to 2.0 on slow storage](docs/operations.md#upgrading-19-to-20-on-slow-storage)
first — it applies to the 2.0.0 boot you may not have taken yet.

## 2.0.0

The 2.0 line, gathering everything from `2.0.0-alpha0` through `2.0.0-beta8`. Those entries stay
below and are the detailed history; this is what changed since **1.9.x**.

Upgrading from 1.9.x is a normal upgrade — schema migrations run on first boot, nothing needs doing
by hand, and no existing content, playlist, schedule or device pairing changes meaning. The
"Upgrading" section at the end of this entry lists the three things worth knowing first.

### Added — slides

A real authoring surface for the thing most people were using a text widget for. `config.template`
is a view — geometry, style, motion, a slot name per element — and `config.fields` is a record. They
meet at render time and nowhere else, so editing a headline three months later writes one string
and leaves the layout untouched. Fifteen signage products were surveyed before this was designed and
not one of them makes the changeable text part of the template; the single vendor that does is the
one where editing later genuinely breaks.

- **Elements**: headlines, text, big numbers, photos, rules and panels, plus **clock, date,
  countdown and QR** moved over from the designer. QR codes are drawn server-side, so a code needs
  no network at the panel and no third-party image service.
- **Fonts**, bundled and served with the slide, so a deck renders the same on Android, Tizen,
  BrightSign and a browser instead of falling back to whatever a panel happened to have. Uploads are
  supported and carry a licence note, because this server redistributes the file.
- **Motion** per element, with the editor showing when the last element settles against the slide's
  own dwell — an animation that outlives its slide reads as a broken player, not a mis-timed one.
- **Portrait and other shapes**, so a deck can be authored for the screen it will land on.
- **Picture and video backgrounds**, with a scrim so white text stays readable over both. A video
  background keeps the still as its poster, so a slow or undecodable clip shows the picture rather
  than a black rectangle.
- **Generated slides**, and then **layered** ones: a background plate plus individual objects cut
  out with real transparency, each landing as its own element with its own entrance, and a headline
  painted as artwork rather than typeset. The words behind that artwork stay a field, so they remain
  editable and are read out to anything that cannot see the picture.

The **Designer is marked deprecating** in the navigation. Widgets made with it still play and are
still editable there; new work belongs in Slides.

### Added — triggers

An external system — a Crestron or Extron panel, a PLC, a button — can put a playlist over whatever
a screen is showing. **Resolved on the screen itself**, so an alarm still works with the WAN down,
which is the entire point: a trigger that needs the server is a trigger that fails in the situation
it exists for. Assigning a trigger is what makes a screen download and pin the target playlist's
media, so an unassigned trigger is a row in a database that will never fire.

Fired over HTTP or UDP, in four wire shapes, because an integrator should not have to know which
kind of box is behind the address. Where a player cannot bind a socket, the server can hold the door
open instead — opt-in, and still gated per device.

### Added — node mesh

Servers can federate: a hub can see a customer's screens, transfer content to them, ask them to
reboot or reload, and read diagnostics — each under its own grant, with the **customer deciding**
what they accept and able to see what was done to them. There is a relay tier for topologies that
need one.

⚠️ Deliberately conservative for this release: enrollment and uplinks are **opt-in**, depth is capped
at two tiers, and the mesh is read-only for the things it does not yet carry across a link
(content, schedules, widgets and layouts are not mirrored).

### Added — running the server on the player

A BrightSign can now run ScreenTinker itself: the server as a real Node process, the player in the
widget beside it. Screenshots, audio-plane muting and LAN trigger ingress all work on that shape.
Video backgrounds composite behind slide content there too, which took a hardware session to prove.

### Added — proof of play that survives an outage

Players queue what they played while offline and flush it on reconnect, deduplicated by a
player-minted id so a re-flush cannot double-count. A 20,963-second hole in the record was what
prompted it.

### Added — workspaces, SSO, and the rest

A second workspace per account; per-organisation SSO/OIDC with DNS-verified domains; HTML bundles
(`.wgt` / `.zip`) as a playlist item; bulk selection and group actions; playlist inheritance that
forks instead of overwriting; Japanese localisation, and locales that no longer have to be complete
to ship. Licences are gated in CI and an SBOM is published with every release.

### Added — a receipt when a payment succeeds

On `invoice.payment_succeeded`, so it covers renewals and portal payments rather than only the first
checkout, and exactly once per invoice — Stripe retries webhooks until it gets a 2xx and can
redeliver regardless.

### Fixed — the event loop was really blocked, and the band was lying about it (#307)

Reported from a 70-screen deployment, and it turned out to be three things at once.

**The band was decided by one 20ms bucket per second.** A sampling window holds ~49 records, and the
99th percentile of 49 records is the maximum — measured on a production instance,
`avg(max_ms − p99_ms) = 0.000` in every window across two hours. Release required five *consecutive*
clean seconds, which a working server never strings together, so one instance sat at `elevated` for
sixteen days with its typical delay at the measurement floor. The band now reads the median of the
last 15 windows. Replaying the real series: 88.6% elevated before, 99.9% normal after. Maintenance
is band-gated, so this was also quietly throttling every prune sweep.

**Closing a play searched the device's whole history** — and `LIMIT 1` cannot help when there is a
sort in front of it. One screen with 377,132 play rows made that query cost **153ms on the event
loop every time it advanced an item**. The server now remembers the row it opened and closes it by
primary key, with an indexed fallback for plays it did not open.

**Plays were started and never closed** — 36,096 open rows in the database this was investigated
against, the oldest three months old, and that set was what the query above had to search. (That
figure is one instance's open set, not a ceiling: a 73-device field install upgrading to 2.0.0 had
494,000. See 2.0.1.) A play now expires once it has been open longer than its
content could have run, closed at its ceiling so a dark screen is never credited with playback.

### Fixed — the trigger form was never styled

It used a CSS class that does not exist, so it rendered as a bare stack of labels appended to the
page. Rebuilt as a proper dialog, and unpublished playlists are no longer offered as a target —
the server refuses them, so listing them only meant filling in the form to be told no.

### Upgrading

- **Nothing to do by hand.** Migrations run on first boot. The #307 index is created then, on a
  1.4M-row table, in about 150ms.
- **The mesh is off unless you turn it on.** No server joins anything by default.
- **The Designer still works.** It is marked deprecating, not removed, and existing widgets are
  unaffected.

## 2.0.0-beta8

A production bug from a 70-screen deployment, the trigger form finally looking
like the rest of the product, and a receipt when somebody pays you.

### Fixed — the event loop was really blocked, and the band was lying about it (#307)

Three defects, found by measuring a production server rather than reading the code.

**The band was decided by one 20ms bucket per second.** A sampling window is one second at 20ms
resolution, so the histogram holds ~49 records — and the 99th percentile of 49 records **is the
maximum**. Measured over two hours of production: `avg(max_ms − p99_ms) = 0.000`, exactly, in every
window. So the band tracked the worst single bucket each second, and release required five
*consecutive* clean seconds, which a server doing real work never strings together. One instance sat
at `elevated` for sixteen days with its typical delay pinned at the 20ms measurement floor. The
band now reads the median of the last 15 windows; a lone outlier cannot move a median. Replaying the
real series: 88.6% elevated before, 99.9% normal after. A sustained storm still reads critical, and
a single catastrophic window still escalates immediately.

That also mattered beyond the label: maintenance is band-gated, so while the band was wrongly
elevated, every prune sweep was being skipped most of the time.

**Closing a play searched the device's whole history.** The query ordered every open row for a
device and took the first — and `LIMIT 1` cannot save you when there's a sort in front of it. One
production screen has 377,132 play rows; that query measured **153ms, on the event loop, every time
that panel advanced an item**. Exactly the signature in the telemetry: 100–300ms spikes in pairs,
about ten seconds apart. The server now remembers the row it opened and closes it by primary key,
with the search kept as an indexed fallback for plays it didn't open.

**Plays were started and never closed** — 36,096 open rows in the database this was investigated
against, the oldest from June. A play now expires once it has been open longer than its content
could have run, at its ceiling, so downtime is still never credited as playback. (Read that count
as one instance's backlog, not the size of the problem: a 73-device field install upgrading to
2.0.0 had 494,000 open rows. See 2.0.1.)

Rehearsed against a copy of a real production database: 36,096 open rows → 11, in about three
minutes, with no downtime credited and the sweep costing 0ms in steady state.

### Fixed — the trigger form was never styled

It used `.modal-backdrop`, a class defined nowhere. The app's modal CSS is `.modal-overlay`. So it
got no positioning, no centering, no dimming and no card — it appended a stack of bare labels to the
end of the page. Nothing errored, which is why it survived: it read as an unfinished feature rather
than as a typo.

Rebuilt on the skeleton every other dialog uses, grouped into five sections, with the sources next
to the token they qualify and Enabled beside Save. Escape, the close button and the backdrop all
dismiss it now — Cancel used to be the only way out.

### Changed — unpublished playlists are no longer offered to a trigger

The server refuses a trigger pointing at a playlist with no published snapshot, and it is right to:
such a trigger syncs with no items and renders nothing, forever, silently. But the dropdown listed
every playlist, so the normal way to meet that rule was to fill in the whole form and be told no.
The one already saved on a trigger stays listed even if it has since been unpublished — dropping it
would silently re-point that trigger at whatever happened to be first.

### Added — a receipt email when a payment succeeds

On `invoice.payment_succeeded`, so it covers renewals and portal payments rather than only the
first checkout. Sent **exactly once per invoice**: Stripe retries webhooks until it gets a 2xx and
can redeliver regardless, and nothing in the Stripe route deduped before — the other handlers only
survived it by being idempotent updates. The claim is taken before the send, and the send happens
after the acknowledgement so a hung mail transport cannot hold a webhook open.

Zero-amount invoices (trials, full coupons, proration credits) do not produce a receipt, and neither
does an invoice that cannot be tied to an account.

## 2.0.0-beta7

The slide editor absorbs most of what the designer could do, and gains two things nothing in signage
does: slides generated as separately animated cut-out layers, and video behind the words.

### Added — clock, date, countdown and QR are slide elements

Four kinds moved out of the designer, which is now labelled **Designer (deprecating)** in the nav
rather than removed: widgets made with it still play and are still re-editable there, and pulling
the entry would strand them in the raw HTML editor.

The security argument is the whole reason this could be done at all. The designer implements these
by building a **script per element**, interpolating an element's configuration into JavaScript
source — `setInterval` with a date pasted in, `fetch` with a URL pasted in — so operator input
becomes program text. The slide renderer has spent its life keeping script out of its output.

Here the script is a **constant**: byte-identical in every document, with no interpolation of any
kind. Configuration reaches it as `data-` attributes through the HTML escaper, is read with
`getAttribute`, and is written with `textContent`, never `innerHTML`. There is no path from a
slide's configuration to executed code, and the tests assert it directly — the emitted script is
compared byte-for-byte against the constant.

Formats are allowlists rather than format strings, time zones and locales are structural regexes,
the countdown target is normalised to epoch milliseconds, and a QR payload only ever becomes module
coordinates. QR codes are drawn server-side from the already-bundled `qrcode` library, so a code
needs no network at the panel and no third-party image service.

Worth knowing if you have used it: **the designer's QR was never real.** Its editor drew a box with
the word "QR" in it, and its publish path has no `qr` case at all, so the element vanished entirely
from the published widget.

### Added — layered slides: generated objects, cut out and animated separately

Describe a scene and get back a background plate plus individual objects with real transparency,
each landing as its own element with its own entrance — rather than one flat picture with text on
top.

The pieces are **generated**, not extracted. Segmenting an object out of a finished image needs a
model, which means a native dependency and a ~100MB asset on a product that deliberately dropped
`sharp`; it is also worse at the job, because an object composited onto a soft background has no
clean boundary and the edges come back ragged around exactly the thin features a viewer looks at.
Instead each object is generated alone on a flat chroma backdrop and keyed out in pure JavaScript.

A bad cut-out still looks like a cut-out, so two measurements decide whether one is kept: how far
the backdrop's border wanders from its median, and whether the key removed anything at all. An
object that fails is skipped, named, and reported — a slide comes back with three layers or two, and
the difference is never something an operator has to notice for themselves.

### Added — lettering: a generated headline that is painted, not typeset

Brush script and painted display type, the things no bundled font can do. **The words stay a
field**: the editor shows them, a regenerate is asked for them, and they are emitted as the image's
alt text, so a slide whose headline is a picture is still readable to anything that cannot see it.
It can never be cropped, and it falls back to real type if it cannot be generated — a slide whose
whole purpose is to say one thing must not come back saying nothing.

Image models misspell, and nothing can verify that the picture spells the headline, so the operator
is told to check it every time.

### Added — video backgrounds

The background layer can be a clip, sitting in front of the still rather than replacing it: the
still becomes the video's `poster`, so what shows while the video loads — and for good on a panel
that cannot decode it — is the picture rather than a black rectangle.

Always muted, and not configurable: autoplay without a gesture is only permitted for muted media,
the player already decides which zone owns the audio, and scenery that talks over the next zone is
a support call.

**Proven on a live XT245.** With hardware z-order a video decodes onto a plane the DOM sits behind,
so a background would play *over* the headline — the inverse of a background. The renderer emits
`hwz="off"`, and a probe on real hardware confirmed DOM composites over a playing video (three
captures seconds apart, the overlay steady while the footage moved). Every other platform ignores
the unknown attribute.

### Added — `fit` on slide images

`cover` fills the box and crops the overflow, which is right for a photograph and wrong for a
cut-out, where the crop slices through the object itself. `cover` remains the default and slides
authored before this render byte for byte as they did.

### Fixed

- A QR added with no styling was a **solid white square**: its modules inherited the element colour,
  which defaults to white, on the white panel behind them. Modules now have their own colour
  defaulting to black, and a deck warning catches an unscannable pair at authoring time rather than
  on a wall.
- Per-element configuration was **silently dropped on every save**. The deck writer rebuilds each
  stored element key by key, so a clock would have lost its time zone the next time the deck was
  touched for an unrelated reason, with the editor still showing the operator's own choice until
  they reloaded.
- Generated objects landed **under the headline**, and a headline as short as "20% OFF" wrapped into
  the subhead. The text band is now reserved server-side, and the geometry assumes the wrap rather
  than the intent.

## 2.0.0-beta6

Two things that had never worked on a BrightSign now do, both proven on a live XT245 rather than
argued from the code.

### Added — the server can hold the LAN trigger door for players that cannot

Triggers are player-side by design so an alarm survives the WAN going down — but that needs the
player to bind a socket, which needs a Node context. BrightSign's server-on-a-player build creates
its widget **without** `nodejs_enabled` (deliberately: a Node-enabled widget "is NOT Node", and
hosting the server there cost four boot failures), so the player has no `require`, `dgram` and raw
`http` both throw, and no listener ever binds. Measured on hardware: trigger ports 7847, 8079 and
8099 all closed. **Enabling triggers on such a device did nothing whatsoever.** Tizen is in the same
position and says so honestly in `capabilities.js`.

The server on that board is real Node, so it can hold the door and hand what arrives to the player
over the socket they already share. On a server-on-a-player the offline guarantee is untouched —
server and player are the same hardware.

* ⚠️ **The player still decides.** The server resolves only *which device* a payload is addressed to,
  by its secret, and forwards the wire text verbatim; accept/reject stays in the one resolver both
  sides already share.
* ⚠️ The secret sweep **does not break early** (reply time would otherwise leak a device's position
  in the list), and "no such device" and "wrong transport" answer identically, so an unauthenticated
  LAN port cannot be used to enumerate secrets or configuration.
* **Off unless `TRIGGER_INGRESS=1`**, and still gated per device by the same `accept_http` /
  `accept_udp` flags an operator already sets. Set `TRIGGER_INGRESS_UDP_PORT` to move the port.

Verified on an XT245: a real UDP datagram across the LAN put the alarm on screen; the clear token
restored the playlist; `GET /api/trigger?secret=…&token=…` did the same.

### Fixed — screenshots on a BrightSign server-on-a-player

⚠️ **The BrightSign screenshot branch had never run on real hardware.** It was gated on
`device.platform === 'brightsign'`, and a BrightSign reports **`Chrome 148`** — its player is the
web player inside a Chromium widget. So the special-case, *including the pre-existing snapshot
queue*, never executed: a capture request was accepted, did nothing, and left the previous frame in
place. On our test unit that frame was ten days old.

The gate is now what the server can actually do (`@brightsign/screenshot` loads in this process)
plus a loopback check on the device, since we capture our own framebuffer and must never send it
labelled as another screen.

⚠️ **If you self-host and rely on BrightSign screenshots, they have not been working.** There is no
data to repair — no capture was ever taken — but the dashboard's "last screenshot" for those devices
is as old as whenever it last worked by another route.

Also new: `/api/status` reports **`screen_capture`**, because the absence of a capture is otherwise
invisible — the request succeeds and nothing happens.

## 2.0.0-beta5

LAN triggers now work on Android. Until this release they had **never once worked on an Android
panel** — three separate defects, each invisible to the test suite, all found by firing a real
trigger at a real device for the first time.

### Fixed — the overlay was built on a network thread, so it was never visible

`TriggerListeners` reads its datagram (or HTTP request) on its own thread and called straight
through to `TriggerOverlay.show()`, which constructs Views and attaches them. The failure mode was
the worst kind: no crash, no log. `dumpsys` showed the box really was a child of the layer — and
measuring **0×0**, because it never got a layout pass.

So the trigger "fired", the controller logged it, the lease ran, the state machine believed a screen
was covered, and the panel carried on playing its playlist. That is the reported "triggers are
inert", exactly. Every view touch now goes through the main-thread handler the class already had.

### Fixed — UDP was dead whenever no multicast group was configured (the default)

⚠️ **`org.json`'s `optString` returns the STRING `"null"` for a JSON null on Android.** The server
sends `multicast_group: null` when unset, and that string reached `InetAddress.getByName()` from
*outside* `joinGroup`'s try — so it threw all the way out and killed the whole listener thread,
including the unicast and broadcast paths that never needed a group at all.

⚠️ **The same trap hits two neighbours, and one is security-relevant.** `secret: null` became the
string `"null"`, and a fire is refused only when the device secret `isNullOrEmpty()` — which
`"null"` is not. **A device with trigger listeners enabled and no secret set accepted
`ST1 null <token>` instead of refusing everything.** `clear_all_token: null` likewise made the
literal token `"null"` clear every active trigger.

**If you have trigger listeners enabled, set a secret** (`POST /api/devices/:id/trigger-secret`).
Devices on this release refuse every fire until one is set, which is what should always have
happened.

⚠️ A JVM test cannot reproduce any of this: the reference `org.json` returns the *fallback* for a
JSON null, and only Android's returns `"null"`. That is why the suite was green. The same trap
already cost this project once, in the `remote_url` download path.

### Fixed — trigger media was never downloaded on Android

The adopt site's comment says the media "is pinned by the same message that pins the base playlist".
True for the **web** player, whose service worker gets trigger URLs appended by
`lib/device-triggers.js`. Android has no service worker — it downloads through `DownloadCoordinator`,
driven by a loop over `assignments` **only**, and trigger items live in a separate array that never
reached it.

So assigning a trigger to a device whose base playlist was unchanged downloaded nothing, and the
fire rendered its black box with no media inside: the "black screen" half of the report.

### Verified on hardware

HTTP POST raw `ST1` line → overlay on screen with its video playing; clear token → base playlist
restored; `GET /trigger?secret=…&token=…` → overlay again. The built-in UDP self-test reports
"this player receives its own group", proving the receive path. An external UDP fire could not be
staged through an emulator's NAT, so that specific path remains unproven end to end.

## 2.0.0-beta4

A one-fix release, and the fix is to beta3's own inference. Worth reading if you run beta3.

### Fixed — a stranded play could be credited with hours it did not play

beta3 added a repair that closes a play left open by an outage, using the start of the play that
followed it. Sound reasoning — but the guard against an implausible span was a blanket 24 hours,
and that is not tight enough. Deployed to our alpha instance, it closed a **20-second clip with a
duration of 31,368 seconds** (8h43m): the device had been offline overnight with no backfill
available, so the "next play" was the following morning and the entire gap was credited to the item.

⚠️ **If you deployed beta3, check for this.** Any row whose `duration_sec` far exceeds the real
length of its content was inferred wrongly and should be reverted to open:

```sql
SELECT p.id, p.duration_sec, c.duration_sec AS real_length
  FROM play_logs p JOIN content c ON c.id = p.content_id
 WHERE p.ended_at IS NOT NULL AND c.duration_sec > 0
   AND p.duration_sec > c.duration_sec + 60;
```

The ceiling now comes from the item's **own length** where we know it — a 20-second clip cannot have
played for eight hours whatever the gap says — with a short grace for rounding and stalls, and a
modest absolute cap where the length is unknown (widgets, images with an operator-set dwell). Beyond
either, the row stays open, which is honest about what we do not know. A genuinely long item still
closes correctly: a 40-minute video is allowed its 40 minutes, which a small fixed cap would have
wrongly refused.

The lesson is the one the rest of that module already followed and this guard did not: a missing
duration reads as missing, but an invented one reads as fact — and would be billed as fact.

## 2.0.0-beta3

Proof-of-play survives an outage now. Found by accident: a host-maintenance window took our alpha
instance down for 5h49m while an Android TV player was mid-soak against it. The screen played
faultlessly the whole time — and the server recorded none of it.

### Fixed — plays during an outage are no longer thrown away (#299)

Playback is offline-native; reporting was online-only. Every player guarded its proof-of-play emit
on a live socket and returned, so a play happening with the link down was discarded where it
occurred — not queued, not retried. `play_logs` had a 20,963-second hole where ~1,040 plays should
be, and nothing anywhere reported the loss. For a product where proof-of-play is frequently the
billable artifact, an outage silently erased the evidence that content ran.

Players now keep finished plays in a bounded, persisted queue and replay them on reconnect with
their **real** timestamps. Three things this had to get right:

* ⚠️ **Complete plays, not replayed start/end pairs.** The server closes a play by finding "the most
  recent open row for this device+content", so a backlog replayed alongside live playback could
  close the row the player has open *right now*. A finished play carrying both timestamps inserts
  in one shot and cannot race anything.
* ⚠️ **The server had to learn to accept a time.** It stamps rows `strftime('%s','now')` — correct
  for live plays, useless for old ones. Replaying through it would have recorded a thousand plays
  as all happening in the seconds after reconnect, which is *worse* than the gap because it reads
  as real data. And because a panel's clock cannot be trusted (a dead RTC reports 1970), times
  outside a sane window are **dropped rather than clamped** into looking plausible.
* ⚠️ **Backfill bypasses the insert throttle.** `PLAY_LOG_MIN_GAP_MS` caps proof-of-play at one row
  per device per 2s to bound a runaway live player. Applied to a flush it would have decimated the
  backlog to roughly one surviving row per 2s of flush time — silently reintroducing the same loss.
  The batch is bounded instead.

Replay is idempotent via a player-minted id with a partial unique index, so a flush that dies
before its ack cannot double-count: trading an under-report for an over-report is not a fix.
Entries clear only on the server's ack, and the queue is bounded so a panel offline for weeks
cannot fill its storage — evictions are counted rather than silent, which is how the original bug
hid.

Covers every player: one shared queue serves the web player (and therefore BrightSign and Fire
TV/Vega) and is copied byte-identically into the Tizen `.wgt`; Android has its own Kotlin port with
the wire shape pinned by tests on both sides.

### Fixed — the play an outage stranded is closed from the play that followed it

One row per outage was beyond the backfill's reach: the item in flight when the link dropped had
its start recorded live and its end lost, so it sat open forever with no duration. The queue cannot
replay it without duplicating the row that already exists.

But the evidence was already in the table — a device advancing to another item proves the previous
one ran until that moment, so the successor's `started_at` is the predecessor's end. This also
repairs rows stranded by **past** outages and reboots, on the first play after upgrading.

* ⚠️ **Same zone only.** A multi-zone device plays several items at once, so the next row for the
  device may belong to a different zone that started while this one was still on screen. Closing
  against it would cut the play short.
* ⚠️ **Never the item playing now** (it has no successor because it has not ended), and **never
  across an implausible span** — a panel that played one item, went dark for a week and returned
  must not have a week of runtime attributed to it. Past the cap the row stays open and honest.
* `completed` is deliberately left alone: advancing is evidence it *played* that long, not that it
  ran to its end — an error-advance looks identical from here.

## 2.0.0-beta2

A player release: two defects reported against 1.9.40 on Android TV, both fixed here. They came
from one operator running five TVs, and both have the same underlying shape — the video path
trusted a signal that a wedged or reconfiguring decoder never sends.

### Fixed — a frozen playlist now recovers itself (#297)

A video advanced the playlist in exactly two ways: ExoPlayer reported `STATE_ENDED`, or it reported
a playback error. A decoder that simply **wedges** reports neither — it stays `READY`, the player
still believes it is playing, and the position stops moving. Nothing in the app ever looked at the
position, so the playlist stopped for good and only restarting the app recovered it.

* A stall detector now watches playback position instead of waiting for an event, and routes a
  wedge into the same self-heal an error already used.
* ⚠️ **The dangerous half of a watchdog is the false positive**, not the miss: firing on a paused
  wall follower, a group-sync member waiting for its slot, or a stream that is legitimately
  buffering would skip content nobody asked it to skip. A stalled item is only reported while the
  player claims to be playing, buffering gets a longer allowance than a stuck `READY` state, and
  a report resets the detector so one wedge cannot advance twice. Most of the nine new tests are
  about *not* firing.

### Fixed — the green screen at the switch to the next video (#298)

`setupExoPlayer()` disabled Media3's shutter, with the comment "hold the last frame instead of
flashing black during a reset/prepare". It does not hold the last frame — it **uncovers the video
surface**, and with `surface_type="texture_view"` the buffer behind that surface during a decoder
reconfiguration is whatever the SoC left there. On several TV chipsets that is uninitialised YUV,
which paints solid green.

That accounts for every detail of the report: TVs only, at the switch to the next item, unaffected
by re-encoding every clip to identical settings (the codec is torn down and re-created on each
`prepare` regardless of resolution), and gone when the playlist loops a single item.

* The freeze-frame the old comment promised is now painted explicitly, into the ImageView stacked
  above the video surface, and cleared on `onRenderedFirstFrame` — the only trustworthy signal that
  the decoder is putting real pixels on screen.
* When there is no frame to hold, the shutter is re-armed, so a brief black hold remains the worst
  case rather than green.
* The cover reuses one half-size bitmap. Capturing at full resolution on every switch would
  allocate ~33MB a time on a 4K panel — on exactly the memory-constrained devices already failing.

## 2.0.0-beta1

First beta of the 2.0 line. The alpha series proved the shape; this is the point at which the
feature set stops moving and the remaining work is verification. Two things landed since alpha8
that change what the product can do — HTML bundles as playable content, and a way to actually
create a workspace — alongside a run of defects that only show up in front of a person.

⚠️ **Two known gaps carried into beta deliberately**, both documented where they live rather than
left to be discovered: a flattened HTML bundle cannot `fetch()` its own files at runtime or stream
embedded video, and Tizen's offline bundle path has never run on a real panel
(`docs/player-parity.md` says which platforms are measured).


### Added — you can create a second workspace

Workspace scoping, invites, member roles, the switcher and the JWT context were all built and
working. What did not exist was any way to make one: a `workspaces` row was written in exactly
two places — at signup and by a platform admin — both hardcoded to the name "Default", and the
tenant-facing router had GET, PATCH, members and invites but no POST.

Production showed 313 organizations with exactly one workspace each. That read like nobody wanted
a second one; it actually meant nobody could have one.

* `POST /api/workspaces` creates one in an organization **you administer**. The org is resolved
  from your own membership; an `organization_id` in the body is honoured only after confirming you
  are org_owner or org_admin there — otherwise the endpoint would mint a workspace inside someone
  else's tenant, which every workspace-scoped route downstream would then treat as legitimately
  theirs.
* ⚠️ **An org role is required, not `can_admin`.** A workspace_admin administers one workspace;
  letting that mint siblings would let anyone handed a corner of a tenant grow it. The creator is
  added as workspace_admin, or they would own a workspace they could not administer or invite into.
* A per-org cap (`MAX_WORKSPACES_PER_ORG`, default 25) stops a scripted caller filling the switcher.
* The switcher gains a "New workspace" control — always visible in the single-workspace view, since
  hiding the only route to an invisible capability behind a hover is how this happened in the first
  place — and a row at the foot of the dropdown.

### Added — HTML bundles (`.wgt` / `.zip`) play as a playlist item

Upload a W3C widget package or a plain zip of `index.html` plus assets, and put it in a playlist
like any other content. Asked for by a BrightSign community contact; it plays on all four players
and survives an outage on three of them.

* A bundle is an **ordinary content row**. The archive is stored exactly as uploaded and is never
  extracted on the server, so it inherits revision-keyed re-download, resumable delivery, the mesh,
  storage quota, replace, folders and expiry — and zip-slip has no target on our disk.
* Validation reads only the zip's central directory. Refuses traversal (after normalising
  backslashes, or a Windows-built archive escapes), symlink entries, encryption, unsupported
  compression, duplicate names, non-UTF8 names, declared bombs, and an archive with no entry point.
  A `.wgt`'s `config.xml` `<content src>` wins over `index.html`.
* The server flattens it into one self-contained document, which is what makes it playable
  everywhere on day one — every player already mounts an iframe and none of them can unzip.
* **Offline** on web, BrightSign and Vega (the render is fetched same-origin and mounted as
  `srcdoc`, so it lands in the service worker's Cache API) and on Android (its own render store).
  ⚠️ Tizen's offline path is implemented but has **never run on a panel**; its online path is
  unchanged. See `docs/player-parity.md`.
* **Limits, stated plainly:** a flattened bundle cannot `fetch()` its own files at runtime and
  cannot stream embedded video. Both are traded away for playing on every platform.

### Fixed — an unrecognised media type stopped the playlist dead

On the web and Android players an item whose `mime_type` matched nothing mounted nothing **and
armed no advance timer**: no media element, so no error event, and neither watchdog re-arms the
rotation. One such item blanked the screen and froze the loop until a socket push or a restart.
Reachable in a single call, because `POST /api/content/remote` stores `mime_type` verbatim from the
request body with no validation. Tizen degraded better but still retried a broken item forever in a
single-item playlist. All three now skip.

### Fixed — "Add Background Image" and "Choose Logo" did nothing on a directory board

Reported as "someone couldn't upload a background picture", and that is exactly what it
was. The image picker referenced `esc()` — added by the escaping sweep on 2026-08-11 and
never imported into `views/widgets.js` — so opening the dialog threw ReferenceError before
it could attach itself to the page. The button was inert, silently, and the promise behind
it never settled.

The same missing import broke two more things on the same day, in the same file:

* the **Weather** widget's config form could not be opened at all (`esc(config.location)`)
* the **Social** widget's config form could not be opened at all (`esc(config.query)`)

Verified against the 1.9.x tree in a real browser: Weather and Social render an empty form
and the picker never opens, all three with `esc is not defined`; adding the import fixes
all three and leaves no page errors.

Nothing caught it. The reference resolves only when the line runs, so a syntax check
passes; every view still rendered, because all three calls sit inside click handlers; and
the whole suite stayed green. `test/frontend-shared-helpers.test.js` now fails when a
frontend file calls a shared helper it has not imported, and the browser smoke opens every
widget type's form.

**This is live on hosted (v1.9.36, since 2026-08-14) and on the 1.9.x branch — it needs the
same one-line fix there.**

### Added — upload a picture from inside the picker

The dialog was read-only, and its empty state said so: "Upload images first from Content
Library". Choosing a background meant abandoning a half-filled widget form, crossing to
another view to upload, and coming back. It now takes a file directly — a button or a drop
— uploads it into the library, and returns it selected.

### Fixed — the image picker could show nothing while the library was full of images

It asked for `/content` with no query, which returns the 100 newest rows of **every** type,
and filtered to images afterwards. A workspace whose last hundred uploads were videos saw
an empty picker, and the search box could not reach them either because it only ever
filtered what had already been fetched. Both the widget picker and the slide editor now ask
the server for images, and for its maximum.

### Fixed — picking an image threw the grid back to the top

Every selection re-rendered the whole list, which re-fetched each authenticated thumbnail
and reset the scroll position. Choosing a fourth background meant scrolling down four times.

### Fixed — a refused upload said only "Upload failed"

The server is specific — unsupported file type, storage limit, no workspace — and
`uploadContent()` replaced all of it with a shrug. It now reports what the server said.

## 2.0.0-alpha8

### Fixed — the slide Motion tab could not be used

Delay and duration each moved one step and stopped. Both sliders triggered a
repaint that rewrote the panel they live in, destroying the control being dragged
on its first input event — the same defect the Style tab had, still present here
because that tab was fixed and this one was not touched.

Motion now matches Style: grouped controls, a slider **and** a number box for each
value, and the entrance replays when you let go of a slider rather than
restarting on every pixel of the drag.

### Fixed — typing a headline lost the caret after every character

The text field on the Content tab had the same problem, in the place it shows
worst: each keystroke rebuilt the panel, so the textarea was replaced and the
cursor went with it. Typing past the first letter was not possible.

### Added — the Motion tab shows timing against the slide

Delay and duration mean nothing on their own: 0.8s is unnoticeable on a
ten-second slide and most of a two-second one. The tab now draws where the
selected element lands against the slide's dwell, with the other elements behind
it for context, and says plainly when something will still be animating as the
slide is replaced — which on a wall reads as text that never arrives.

### Internal

The rule those three bugs broke is now enforced rather than remembered: a guard
fails the build if any live-value handler triggers a full repaint, if the two
update paths are collapsed back together, if a typed number commits on every
keystroke, or if the editor stops taking its fonts and animations from the
server. It found the third instance itself.

## 2.0.0-alpha7

Two fixes and one addition, all found by using the thing.

### Fixed — the slide Style panel could not be used

Every slider called a repaint that replaced the panel's own HTML — including the
control being dragged. The slider you were holding was destroyed on its first input
event, so it moved one step and stopped, and the colour picker closed the moment you
picked a colour. It looked fine and did nothing.

Value changes now update the stage, the thumbnail and the header and leave the
control under the pointer alone. Structural changes — adding, deleting, reordering —
still repaint everything, because the list of things to inspect has changed.

While it was open, the panel was rebuilt around that: every value has a slider **and**
a number box, so you can drag to find a look or type to match one; controls are grouped
into Position & size, Type and Appearance; weight and align are buttons rather than
dropdowns; and the colour control is a real swatch instead of the plain white bar a
native colour input renders as until its internals are styled.

### Added — picture backgrounds

A slide can sit on a photo from your content library, with a **Dim** control.

The dim is not decoration. The photo is whatever you had, its contrast varies across
the frame, and white text over a bright sky is unreadable from the far side of a lobby.
It renders as a scrim between the photo and the words — dimming the photo needs image
editing, dimming the text ruins it. The background colour stays underneath, because
that is what shows while the photo downloads and what stays if it never arrives.

### Fixed — a failed BrightSign server install now says why

When a payload install failed part way, the log on the device simply stopped and the
reason went to two places nobody can reach: a status listener bound to localhost, and
an on-screen buffer that is gone at the next reboot. The one file a technician can
fetch remotely contained everything except the cause.

Worse, the tree replace is not atomic. Dying part way leaves a mixture — the version
file already updated while half the modules are the old ones — and that tree boots,
because a failed update is deliberately survivable. The box then reports a version
nobody built.

Failures are now written to that log, naming the file the install died on. A marker
records that a replace was interrupted, and the next boot reinstalls rather than
trusting the version number.

⚠️ On an existing player this takes **two reboots** to arm: the launcher ships inside
the payload, and a new launcher only runs from the boot after it is installed.

### Note on upgrading

Still a pre-release, so Android players on the stable channel will not take it.

## 2.0.0-alpha6

Slides. A deck of PowerPoint-style pages you build in the dashboard, each element with its own
entrance, published as a playlist your screens already understand.

### Added — a slide editor

**Slides** in the sidebar. Build a deck, drag elements around the stage, and give each one an
entrance — rise, drop, slide, zoom, wipe or fade, with its own delay and duration. Headline, text,
big number, photo, rule and panel. Three property tabs per element plus one for the slide itself.

Publishing emits one slide widget per page and a playlist that orders them, so nothing downstream
had to learn a new content type: scheduling, groups, inheritance and every player keep working on
objects that already existed.

**Editing text does not rebuild the layout.** A slide keeps its geometry, style and motion in a
*template* and its words in a *record*, joined when the slide renders. That is what makes coming
back in three months to change a number actually work — and it is the thing every other widget in
this product gets wrong by baking content into its HTML.

**Saving is not publishing.** Somebody part-way through a deck has every right to a slide that does
not add up yet, and nothing reaches a wall until they say so.

### Added — fonts, finally

Five families ship with the server — Inter, Archivo, Oswald, Bitter and JetBrains Mono — so a slide
looks the same on Android, Tizen, BrightSign and a browser. Before this there was no font pipeline
at any layer: the old designer offered "Impact", which exists on none of those, so the same slide
rendered differently on every panel.

All five are under the SIL Open Font License, which permits the redistribution this product
performs — every screen showing a slide downloads the face from your server.

You can **upload your own** for a brand face: `.woff2`, `.woff`, `.ttf` or `.otf`, checked by
content rather than by filename. Delete one later and slides using it stay readable in a bundled
family rather than falling back to whatever the panel happens to have.

### Fixed — an Android bug that would have made decks unusable

Playlist continuity was keyed on content id, and widget items have none. In a playlist made of
slides every item looked identical, so any edit snapped playback back to the first slide — and then
returned without re-rendering, leaving the old slide on screen with the index pointing elsewhere.
Fixed with an identity that includes the widget, plus a re-render when only the revision moved.

### Fixed — releases were shipping short, silently

CI never built the two BrightSign artifacts that make a player run the **server** rather than just
the player. Every release since they existed went out without them and nothing said so. They are
built in CI now, the payload manifest ships beside its payload, and `finalize-release.sh` refuses
to finish if any expected asset is missing.

Release tarballs also carried `server/.claude/` tooling files — all zero bytes, nothing leaked, and
now excluded and caught by the credential gate.

### Added — naming your servers

Every server in a mesh has a name its peers display. It defaulted to the machine's hostname and
there was no way to change it — the setter existed and had no callers, so a lab of three servers
was three boxes all called `i9`. Rename under **Servers**; the name reaches every peer on the next
report, and travels upward only, so nobody above can rename your server for you.

### Added — remote diagnostics, verified content, and passing content on

An MSP can see *why* a customer's screen is unhealthy, under its own grant, with error payloads
reduced to the message and a URL's origin — never the query string. Content is checked before it is
served, by size every time and by digest when the file has actually changed. And a relay can pass
content on to a server below it when all three parties agree.

### Note on upgrading

Still a pre-release, so Android players on the stable channel will not take it. The mesh remains off
unless `MESH_ACCEPT_ENROLLMENT` or `MESH_ALLOW_UPLINK` is set.

## 2.0.0-alpha5

The mesh stops being read-only. A hub can now send content to a customer's server and ask its
screens to do things — and every one of those is a *request* the receiving server decides on, using
its own grant, its own disk and its own rules. Servers also finally have names.

### Added — a hub can send content to a customer's server

Content pushed from a hub is offered, not delivered: the receiving server checks the grant its own
operator gave, the disk budget that grant carries, and the free space it actually has, then accepts
or refuses and says which. Transfers resume where they left off rather than restarting, which is
what makes a 400 MB video survive a site link that drops. Abandoned transfers are swept.

One campaign can be sent to many customers at once. The batch re-checks visibility and permission
per server, so it cannot reach a customer a single send could not.

### Added — a hub can ask a customer's screens to reboot, reload or change settings

Under a separate grant, with a deliberately smaller command set than a local operator has. The
consent screen says "reboot, reload, change settings on screens", so `shell` and `install_apk` are
not in it — a consent screen that overstates what it grants is worse than none.

### Added — the customer can see what was done to them

Every write a hub performs against a customer's server is recorded on that server, visible to its
own operator, and cannot be edited or suppressed from above. An MSP relationship a customer cannot
audit is not one they consented to.

### Added — a relay tier

A hub can pass content on to a server further down, but only when all three parties agree: the
content's owner marked it relayable, the relay operator opted that client in, and the receiving
server's own grant allows it. None of the three is substitutable for another. Telemetry travels the
other way through a relay under the same rule.

### Added — topology, and names for the servers in it

The Servers view draws the estate as a tree: direct neighbours, servers further away, how many hops
a screen's data crosses to reach you, and which server relayed it. Previously a three-tier mesh was
indistinguishable from a two-tier one.

And servers can be named. The name defaulted to the machine's hostname and there was no way to
change it — the setter existed and had no callers, so a lab of three servers was three boxes all
called `i9`. An instance owner can now rename theirs under **Servers → Rename**; the name reaches
every peer on the next report. It travels upward only: nobody above can rename your server.

### Added — remote diagnostics, under their own grant

A hub can see why a customer's screen is unhealthy, not merely that it is. Error payloads are not
forwarded wholesale: what travels is the message, the fingerprint, and a URL's origin and path
without its query string.

### Added — bulk selection and group actions on the dashboard

Select several screens and act on them together (#296).

### Added — playlist inheritance that forks instead of overwriting

A per-device edit to a group's playlist now forks a copy rather than editing the playlist every
other device in the group is using.

### Fixed — a long list of things that only three real servers could find

Among them: the write path could not be reached by any user on any install; a backslash walked
through the path allowlist; the disk budget could be bypassed by omitting a field; a delete could
take another customer's bytes with it; a mandated retry double-applied; a restore restarted every
screen that already had the content; content ids were never translated between servers, so a push
would have failed even once everything else was right.

### Fixed — the API documented six commands and accepted twenty-two

`POST /groups/{id}/command` had grown three times and the spec kept the original six, so an
integrator would conclude their token could reboot a screen but not set its volume. A contract test
now fails if the two ever disagree again.

### Added — API documentation for things that already shipped

`POST /devices/{id}/command` (commanding a single screen was reachable only over the dashboard
socket) and the whole `/triggers` surface, which shipped in alpha4 undocumented.

### Note on upgrading

The mesh is off unless you turn it on: with `MESH_ACCEPT_ENROLLMENT` and `MESH_ALLOW_UPLINK` unset
there are no mesh routes at all. As with alpha4, this is a pre-release version — Android players on
the stable OTA channel will not take it.

## 2.0.0-alpha4

Triggers become usable, and a QA pass found that the previous build could not switch them on.

### Fixed — the feature could not be enabled at all

Nothing anywhere wrote a device's trigger secret or its accept flags. The server read them, the
player consumed them, the dashboard rendered their diagnostics — and no route ever set them, so the
secret was always empty, every payload was refused, and no listener ever started. There is now an
API and a form on the device page for the listener settings and the shared secret.

### Fixed — a trigger produced a black, silent screen on a real panel

Two bugs compounded. The overlay was created unmuted, and unmuted playback without a user gesture is
refused outright — a signage panel never gets one — so the alarm video never started, and with a
single-item trigger there was nothing to recover it. Meanwhile the base playlist was being silenced
underneath it. The net effect of firing a trigger was worse than not having the feature.

### Fixed — trigger content did not reach the screen until it happened to reconnect

Creating, editing or deleting a trigger pushed nothing, so a panel that had been running for weeks
never learned about it. Publishing an edited playlist reached only screens using it as their main
playlist, never those using it as a trigger target — so an operator could swap an evacuation notice,
see "Published", and have every panel keep showing the old one. Both now deliver immediately, along
with the content the trigger needs so it still works with the network down.

### Fixed — a trigger could be saved that could never play offline

A trigger whose playlist contained a web page, a YouTube video, or an item whose file had been
deleted would save without complaint and then show nothing when it mattered. These are now refused
at save time, naming the item.

### Fixed — device credentials were readable by API tokens

A read-only integration token could list a device group and receive the credential a screen uses to
authenticate, plus its settings PIN and trigger secret. Two other routes returned the trigger secret
after a rename. Unrelated to triggers in origin; found while reviewing them.

### Added — the Android player can show triggers

Android renders a trigger's playlist from its local cache, so it works offline, and silences the
main playlist while the overlay is up.

### Known limitation

Trigger audio behaviour is unverified on BrightSign hardware. The player uses two independent
mechanisms to silence the main playlist so it works if either is honoured, but confirming it needs
someone listening at a panel.

## 2.0.0-alpha3

One fix, and it is the one that makes the previous two releases reach a player at all.

### Fixed — a BrightSign player's launcher could never be updated

The server package installs onto the player and replaces the whole server tree. The small launcher
that boots it sits beside that tree, and the installer updated it by copying the new copy up itself.

On real hardware that copy silently did nothing. The package installed, the server ran, the version
number changed — and the launcher stayed exactly as it was when the player was first set up. The
only record of the failure went somewhere unreachable from the device, so nothing anywhere said so.

⚠️ **Every launcher fix so far was affected**, including the 24-hour update check added in
2.0.0-alpha2, which exists precisely so a running player does not need someone to power-cycle it.
Until this release, that check could not have arrived on any player in the field.

The launcher now travels at the top level of the package and is installed by the same mechanism that
places its other 9,630 files. A package built before this change cannot update a launcher, and the
install log now says so rather than leaving no trace.

**If you have a player on 2.0.0-alpha0, alpha1 or alpha2, it needs one more manual reboot to take
this release.** After that its launcher updates with every package, and the 24-hour check takes over.

### Known limits

Unchanged from 2.0.0-alpha0 — read-only, two tiers, no content/schedules/widgets/layouts across a
link, and both sides on 2.0.0 or newer. See that entry.

## 2.0.0-alpha2

Everything here came out of watching a real BrightSign take the previous release, rather than from
reading code. The mesh is still **off by default** and still read-only; the limits under
2.0.0-alpha0 all still apply.

### Added — a running player checks for a new server payload every 24 hours

The check ran once, at boot. A player that stayed up for a month never saw a single release, so
updating it meant someone power-cycling it — the manual step the update path exists to remove.

It asks for the small manifest, not the 80MB package. When something new is published the player
**reboots** so the boot path installs it: the server runs inside the launcher process, so it cannot
be replaced underneath itself, and rebooting reuses the install that runs on every cold start rather
than a second, rarer copy of it.

⚠️ **Each published payload is worth exactly one reboot.** If an install does not take, the player
stays where it is and says why in `.payload-install.log` rather than rebooting every day and
re-downloading the package each time. Checks are jittered, because a fleet provisioned together
boots together and would otherwise all ask in the same second forever.

Configure with `updateCheckHours` in `st-config.json` (24 by default, `0` checks only at boot).
`autoUpdate: false` still pins a player to what it has and disables this with it.

### Fixed — a connected server showed the version it had on pairing day

`peer_version` was written once, at enrollment, and never updated. A player that took a new release
and was demonstrably running it still appeared on the parent as whatever it ran when it was paired.
The Servers view calls that column **version skew**, which makes a frozen value worse than no value
at all: it is the field you check to confirm a fleet took an update, and it answered with the past.

It now refreshes from the peer's own reports. A report relayed from further down the tree updates
that node, not the link it travelled over.

### Fixed — a player could quietly lose the ability to see the next payload

The installer recorded the payload's checksum *after* refreshing its own launcher. A player was
found running the current release with no checksum recorded at all — and because the checksum is
what detects a **rebuild** of an unchanged version string, that player would have kept booting
happily while never taking another payload.

The checksum is now written as soon as the tree is verified, before anything optional, and read back
afterwards, because an empty write is otherwise indistinguishable from success. The install log also
records the stages in between, which previously wrote nothing at all across the riskiest part of the
update.

### Known limits

Unchanged from 2.0.0-alpha0 — read-only, two tiers, no content/schedules/widgets/layouts across a
link, and both sides on 2.0.0 or newer. See that entry.

## 2.0.0-alpha1

The second Node Mesh alpha. The mesh is still **off by default** and still read-only; the limits
listed under 2.0.0-alpha0 all still apply unchanged. This release is what using alpha0 on real
hardware turned up, plus a player fix that has nothing to do with the mesh and matters to everyone.

### Fixed — a duration-only playlist edit never reached the player (#295)

Change nothing but an item's duration, publish, and a running player kept advancing on the old
value. Reloading the page did not help either, because the stale duration was also in the player's
local cache.

The player fingerprints the item list to decide whether a change is big enough to **restart**
playback, and duration is deliberately not part of that — a duration edit must not send the screen
back to item 1. It simply had nowhere else to be applied.

It is now applied in place and written to the cache, along with **every other per-item field that
does not need a restart**: mute, captions, subtitles and title were in exactly the same trap. A mute
change on the item currently on screen takes effect immediately rather than at the next loop.

Reported, diagnosed and patched by **@stuart-hampl**, who also spotted that duration was not the
only field affected. Thank you.

### Fixed — a remote screen shows a picture

Screenshots from a connected server now render in the Displays list and on the device page. The
proxy was there in alpha0 and did not work in a browser: it required an auth header, and an `<img>`
tag cannot send one.

### Fixed — BrightSign server upgrades

The BrightSign server package can now update itself in the field instead of needing a card pulled:
it fetches a manifest, compares a checksum, and installs only on a real difference. First install is
handled too, which the first cut of this missed — a player with no payload yet would sit waiting for
a change that had already happened. Every install verifies its checksum before extracting.

The bootable package is now called **`autorun-server`** rather than `autorun-boot`.

### Added — Simplified Chinese, and French at full parity

- **Simplified Chinese** (`简体中文`), complete — 1821 of 1821 strings. Contributed by **@huyuy77**.
- **French** goes from 1156 to 1821 strings, so it is no longer half English in practice.
  Contributed by **@giyokun**, who also corrected a set of Japanese machine-translation artefacts —
  "opt-in" had been rendering as *optional power-on*, and "clean exit" as a literal pretty doorway.

### Known limits

Unchanged from 2.0.0-alpha0 — read-only, two tiers, no content/schedules/widgets/layouts across a
link, and both sides on 2.0.0 or newer. See that entry.

## 2.0.0-alpha0

The first build of **Node Mesh**: connecting one ScreenTinker server to another, so an operator
running several of them — or an MSP watching customers who each run their own — can see and work
across all of them from one place.

⚠️ **This is an alpha, on the `2.0.0` branch, and the mesh is off by default.** With
`MESH_ACCEPT_ENROLLMENT` and `MESH_ALLOW_UPLINK` unset there is no new API surface, no new socket
namespace, no background work and nothing new in the UI. An install that never sets them should be
indistinguishable from 1.9.x.

### Added — one server can observe another

Two servers pair with a short-lived, single-use code. The side **giving** the data decides what
travels: a grant is an explicit list of categories (health, identity, what is scheduled to play,
proof of play, screenshots…), each described in plain language at the moment of the decision rather
than as a vocabulary to look up. `[]` means nothing is shared, and it is the default.

A server also chooses **which workspaces** go up. Sharing every workspace — including ones created
later — is the instance owner's decision alone; anyone else names workspaces they administer, and
naming one they do not is refused rather than quietly trimmed.

Connected servers appear as **orgs in the ordinary workspace switcher**, and their screens in the
ordinary Displays list, with the device page rendering exactly as it does for a local screen. It is
read-only for now, said once in a banner rather than as a disabled state on every button.

### Added — Servers, Activity and Reports

- **Servers** — the connected servers, the topology (per-link health, version skew, depth limit) and
  pairing.
- **Activity** now shows open alerts from *every* connected server beside this one's. There is no
  such thing as "a remote outage" to the person on call; there is an outage.
- **Reports** gains a per-client uptime report with a CSV export — the artifact an MSP hands a
  customer. ⚠️ It reports **coverage** beside uptime, because a site whose link died a week ago sends
  no incidents and would otherwise score a flawless 100%.

### Changed — status is tri-state

A remote screen is *online*, *offline*, or **last known** — amber, not red — when the server that
reports it cannot currently be reached. A WAN blip on one link must never paint 400 healthy screens
red and send an engineer to a working site. Every remote row carries its age.

### Changed — telemetry

`wifi_ssid` is no longer collected, stored or displayed. 94% of its values were not SSIDs at all, and
the ones that were are customer network names, which are geolocatable against public wardriving
databases. Signal strength stays: the name was the liability, the signal is what an installer acts
on. `cpu_usage` is rounded at the source, where nothing has ever displayed more than a whole percent.

### Performance

A reporting child sends **one batched message per cycle instead of one per screen** — 402 messages a
minute becomes one for a 400-screen site — compressed on the body, which takes a cycle from 227 KB to
around 8 KB. Batching is negotiated: a server that does not understand batches is sent individual
payloads exactly as before. Reads served to a parent run on a **worker thread** where the platform
has one, and inline where it does not, with both paths returning the same answer.

### Known limits in this alpha

- **Read-only.** A connected server can be observed and browsed, not changed. The vocabulary for
  write grants exists and is deliberately unused.
- **Two tiers.** `MESH_MAX_DEPTH` is 2. Deeper trees are implemented and tested but stay locked until
  two tiers have run on real hardware.
- Content, schedules, widgets and layouts are not yet readable across a link, so those panels are
  empty when viewing another server rather than showing your own.
- Both sides of a link must be on 2.0.0 or newer.


## 1.9.39

A single wording change, following feedback on the white-label work in 1.9.38.

### Changed — the hide-branding toggle no longer names anyone

In 1.9.38 the setting read `Hide "<your brand>" branding` on a white-labelled instance, because it
was included in the brand substitution. That was backwards: the toggle hides the *platform's*
attribution, not the operator's own name, so on an instance branded "Acme" it offered to hide Acme's
branding.

It now reads "Hide platform branding", and the equivalent in the six other translated languages.

### Fixed — a missing database driver is repaired again on Node 20 and 22

1.9.38 made `better-sqlite3` an optional dependency, so that a host without a compiler installs
cleanly and falls back to Node's built-in driver. That fallback needs Node 24: on the 20.x and 22.x
lines the built-in is absent or behind a flag, and there a missing `better-sqlite3` means the server
cannot start at all.

npm will quietly skip an optional dependency whose install script it declines to run — leaving an
install that reports success and a server that will not boot. The startup check now treats optional
dependencies as required on any host that has no built-in driver, and repairs them like any other
missing package.

### Upgrading

No migrations, no configuration changes. Nothing to do.

## 1.9.38

A fix for anyone running the server on the display itself, and the white-label gaps a reseller
reported.

### Fixed — a player hosting its own server showed a black screen

On a BrightSign running ScreenTinker for the screens around it, the player area was black once the
first account existed. Nothing was broken in the player: the page and every one of its scripts
loaded normally, and nothing appeared in any log.

The device shows a local page that layers the player in a frame, and the server sends
`X-Frame-Options: SAMEORIGIN`. That local page is served from `file://`, which is not the same
origin, so the browser refused to draw the frame and left it black.

The header is now dropped only when the server was started as a player host and the request came
from the machine's own loopback interface. An ordinary server is unchanged, and so is any request
arriving over the network — which is where clickjacking would have to come from.

It also applies to what the player embeds, not only the player itself: browsers judge that rule
against the top-level page, so widget and kiosk views inside a playlist would otherwise have gone
black one level deeper.

### Fixed — white-labelling left the product name in a dozen places

Reported by a partner reselling the platform under their own brand (#292).

**The APK download filename.** Downloads saved as `ScreenTinker.apk` regardless of branding, which
told whoever received the file exactly what the upstream product was. It now uses the configured
brand name, resolved from the domain the request arrived on, sanitised to something safe as both a
filename and an HTTP header.

**Users created by an administrator no longer ask to be verified.** They were created unverified, so
they met a "Please confirm your email address" banner they could not dismiss — and on an instance
with no mail server configured, could never clear. Nobody sends a verification link to an account an
administrator provisioned.

**Nine user-facing strings** — setup instructions, the empty-dashboard hint, onboarding, two sign-in
errors — named the product directly and now use the configured brand, in all seven translated
languages. An install with no brand set reads exactly as before.

Three references were deliberately left as they are: the brand-name field's own placeholder, the
explanation of what install statistics report to the upstream project, and the widget security
warning.

### Upgrading

No migrations, no configuration changes, and nothing to do differently. Hosted and self-hosted
installs are unaffected by the framing change unless they run the server on a player.

## 1.9.37

Two fixes worth upgrading for on their own, and a change to how the server picks its database driver.

### Fixed — the password box disappeared while you were creating the first account

On a brand-new install with no users yet, typing an email address into the sign-in form made the
password field vanish and the button change to "Next". There was no way to finish creating the first
account, which is the only thing a fresh install can do.

The cause was the identifier-first sign-in flow, which asks the server which provider an address uses
before offering a credential. That question has no meaning when the user table is empty — there is
nobody to identify, the operator is creating the first account — but the "you edited the address, go
back a step" handler still fired on the first keystroke and took the password field with it.

First-run setup now ignores that flow entirely rather than being initialised into a state a later
keystroke could undo, and the decision about what the form shows lives in one place instead of two
mutable flags updated from four listeners.

**If you are installing on your own hardware, this is the fix you want.** The bug only appears before
the first account exists, so it never shows up on an established server — and it made a first install
look broken.

### Fixed — a fresh checkout could not resolve the server's dependencies

`server/node_modules` was committed as a symbolic link pointing at its own absolute path. Anything
that followed it got a filesystem loop, so a fresh clone produced a server whose dependencies could
not resolve, and building the BrightSign package failed outright. Only people working from the git
repository were affected; released tarballs and Docker images were not.

### Changed — the SQLite driver is now chosen when the server starts

The server prefers `better-sqlite3`, as it always has, and falls back to Node's built-in
`node:sqlite` when the native module is unavailable. `better-sqlite3` is therefore now an *optional*
dependency.

**Nothing changes for an ordinary install**: where the native module builds, it is used. What changes
is that a host without a compiler — a player, a minimal container, a machine whose Node version moved
— now starts on the built-in driver instead of failing, and the startup check no longer attempts a
source rebuild it cannot complete there.

Both drivers are run against the full test suite on every change, which was the real motivation: the
player package used to be produced by rewriting the server at build time, so the database layer it
shipped with had never been executed by any test.

### Added — a BrightSign player can host the server

A BrightSign XT245 can now run ScreenTinker itself, serving the displays around it, with the setup
address on screen until the first account exists and the player taking over afterwards. It is opt-in
per device and off by default. Video thumbnails and durations work there too: the package carries
`ffprobe` and `ffmpeg` built for the player.

Those binaries are unmodified FFmpeg 7.1.1 under the LGPL, built without any GPL component, and the
licence ships beside them. `legal/third-party.html` gains the corresponding notice — and drops Sharp,
which it still listed although 1.9.34 replaced it.

### Upgrading

No migrations and no configuration changes.

`scripts/upgrade.sh` needs no adjustment: `npm ci --omit=dev` still installs `better-sqlite3`, because
optional dependencies are installed by default. To deliberately run on the built-in driver — Node 24
or newer — set `ST_SQLITE_DRIVER=node`. Setting it to `better-sqlite3` makes a missing native module a
startup error rather than a silent fallback, which is worth doing where you expect the native driver
and want to be told if it is gone.

## 1.9.36

A single fix. **1.9.36 replaces 1.9.35** — see below for whether that affects you.

### Fixed — 1.9.35 would not start on a server collecting install statistics

A server with install-statistics collection switched on could not start 1.9.35. It threw
`ReferenceError: Cannot access 'db' before initialization` while loading, before it began listening,
and a service manager configured to restart it would do so in a loop.

**Almost nobody is affected.** The fault is inside a block that only runs when a server is configured
to *collect* statistics from other installs — not when it merely reports its own. That is a single
deployment, not a normal install. If you have never set `TELEMETRY_COLLECTOR`, 1.9.35 runs correctly
and this release changes nothing for you.

The cause was a reference to the database resolved when the file loaded rather than when the request
arrived, in code that had been moved earlier in the same release.

### Changed — the startup check now covers configuration only one deployment uses

The fault above shipped through a full test suite and every CI job green, because the affected block
is switched on by configuration that no test set. It had never executed anywhere except the one
server that turns it on.

The startup smoke check now boots with that configuration enabled and confirms the routes it adds
actually answer. Code that only one deployment runs is exactly the code an automated check has to
exercise, and it now does.

### Upgrading

No migrations, no configuration changes, and no dependency changes from 1.9.35 — this release only
alters when one value is read. Upgrading from 1.9.34 or earlier, the 1.9.35 note still applies:
`npm ci --omit=dev` is required in both directions, which `scripts/upgrade.sh` already runs.

## 1.9.35

A maintenance release. Two faults where the product was working correctly and still looked broken to
whoever was standing in front of the screen, plus the dependency advisories that could reach a running
server.

No migrations and no configuration changes. See the upgrade note at the end of this entry.

### Fixed — a player could get stuck on an update it was never able to install

A staged update is saved under a filename built from the version the server advertised. If a server
advertised one version while still serving the file for an older one, the player saved the old file
under the new name — and from then on found it, verified its signature, accepted it, and installed
something that changed nothing. The version never moved, so the same update was offered again, and the
player retried the same no-op until it hit its attempt limit.

The signature check passed the whole time, correctly: the file was genuine, it was simply the wrong
one. Worse, fixing the server did not help, because the bad file was reused before anything was
downloaded. Recovery meant deleting the file on the device by hand.

A staged update is now reused only when the version inside the file matches the version being
installed, and a fresh download is checked the same way before it is applied. A server serving the
wrong file now says so — *"server served 1.9.33 but advertised 1.9.34 — the update on the server is
stale"* — and the file is deleted instead of kept. That makes this self-healing: once the server is
corrected, the player recovers on its own.

**Clear update cache** on the device page discards every staged update on a player. The version check
should make it rarely necessary; it exists because a player already holding a bad file predates this
release and cannot benefit from the check, and because the alternative is a cable and a laptop.

### Fixed — directory search showed the system keyboard on top of its own

The directory-search widget draws its own on-screen keyboard, sized and themed to the panel and on by
default. On Android it was never visible. The page puts the cursor in a real text field, which is the
signal for the device to raise its system keyboard — over the bottom of the screen, exactly where the
widget's keyboard is.

So a wall-mounted directory showed the phone keyboard: split across the screen, with microphone, GIF,
emoji and a settings key that opens the keyboard vendor's own interface on a kiosk. On one panel the
only keyboard installed was voice input, so touching the search box opened a microphone. The widget's
own keyboard had been underneath the whole time.

When the widget draws a keyboard, it now tells the device not to raise one. Turn the built-in keyboard
off and the system keyboard behaves as before — with nothing to cover, it is the only way left to type.

### Changed — the dependency advisories that could reach a running server are cleared

Every high-severity advisory affecting a production install is resolved, including eight in the mail
library covering SMTP command injection and header injection. The remaining advisories are in
development-only tooling that is not installed on a server and cannot be reached from one.

The real-time connection to players is deliberately untouched: the fix there was a patch to the message
parser with no change to the format players speak, so nothing about an existing player's connection
changes.

Sending mail was previously covered only by tests that substituted the mail library for a stand-in,
which would have stayed green through any change in the library itself. It is now also tested against
the real one.

### Added — an install that collects statistics can show the total on its landing page

Where install statistics are being collected, the landing page can show how many screens have been
deployed in total. It is an aggregate across every install that chooses to report, so it says nothing
about any single one.

This does nothing on a normal install: the figure is served only where collection is switched on, so a
private server never publishes its own screen count, and the line is hidden entirely rather than
showing a zero.

### Changed — release notes are the written ones

Published release notes now come from this file rather than from a list of commit subjects. The
previous release announced itself as one commit titled "chore(release)" while the entry describing it
sat here unread.

### ⚠️ Upgrading from 1.9.34 reinstalls dependencies

This release changes `server/package.json`, so **`npm ci --omit=dev` is required, not optional** — in
both directions. `scripts/upgrade.sh` already runs it, and the server repairs a missed install at
startup where it can reach the npm registry.

Docker deployments need no action; dependencies are installed inside the image.

## 1.9.34

Single sign-on is the headline, rebuilt rather than extended — because of a vulnerability in what
was there before. Alongside it: the last native image dependency is gone, several players that
could not install updates now can, and an install can optionally report how many screens it runs.

No migrations and no configuration changes. See the upgrade note at the end of this entry.

### Fixed — the old sign-in path could be replayed by any site you had signed into
What shipped as "OAuth" verified almost nothing. It asked whether an **access** token was valid and
then trusted the email address that came back, never asking the only question that matters: *who was
this token issued for?* Any other site a user had signed into — anything holding a token with the
right scope — could replay it against ScreenTinker and receive a session as that user. No password,
no interaction from the victim.

Identity now comes from an **ID token only**, with the signature checked against the provider's
keys and `iss`, `aud`, `azp`, `exp` and `nonce` all verified. One flow for every provider:
Authorization Code with PKCE, completed server-side. Google and Microsoft became ordinary entries
rather than hand-written special cases, which is what removed the two paths that were wrong.

### Added — organizations bring their own single sign-on
Instance-wide providers stay the default and are now unlimited in number. On top of that, an
organization can connect its own identity provider — Entra, Okta, Auth0, Keycloak, anything speaking
OpenID Connect — configured by that organization's own admins in Settings, with no operator
involvement and no restart.

A provider may only assert addresses at domains the organization has **proved it controls**, via a
TXT record at `_screentinker-verify.<domain>`. An unverified claim lapses after eight hours and
releases the domain, so a typo cannot park someone else's domain indefinitely. A domain belongs to
one organization only. Proof by delegated name (CNAME) is refused outright: it would need a wildcard
zone we do not operate, and it would turn a subdomain takeover into an apex takeover.

An organization's provider never appears publicly. The login page reveals it only after someone
enters an address at a verified domain, so a guessed domain cannot confirm who your customers are.

**Require single sign-on** is available per organization: passwords refused, other providers
refused, the instance's own Google and Microsoft buttons refused — otherwise "requires SSO" would
just be renaming the bypass. Turning it *off* again needs a platform administrator to approve the
request, so one compromised org admin cannot quietly reopen password login. Break-glass for a
platform administrator is the correct password and nothing else, and a wrong password returns the
same refusal everyone else gets, so it cannot be used to discover whether an account exists.

⚠️ **Enabling it clears the passwords** of members at verified domains. That is not reversible
without a reset.

Entra sends no `email_verified` claim, which is why a Microsoft provider is trusted on other
grounds: an instance-wide Microsoft entry is pinned to a single directory chosen by the operator,
and an organization's own provider is believed once it has verified a domain — the DNS proof stands
in for the claim, since whoever controls a domain's DNS controls its mail. A provider that has
verified nothing assumes nothing, and an explicit `email_verified: false` is refused from anyone.
Other providers that verify addresses without saying so can opt in with
`OIDC_<SLUG>_ASSUME_EMAIL_VERIFIED=true`.

**With no SSO environment variables set, the product behaves exactly as it did before.**

### Added — an existing account can move to single sign-on
Signing in with a provider has always refused to take over an account that already has a password,
and that refusal is right — otherwise anyone who could persuade a provider to assert your address
would inherit your account. But the way out had never been built, so an account created with a
password simply could not use single sign-on.

**Settings → Sign-in method** now offers it, in both directions. An account has exactly **one**
credential: linking **deletes** the password, and the confirmation says so, because a password left
behind is a second way in that you believe you replaced. Unlinking asks for the new password first
and applies both changes together, so the account is never left without a way in.

The account being linked is the one you are **signed in as**, never whichever account matches the
address the provider returns — that is what separates linking from the takeover the login page
refuses. Only providers configured on this server can be linked; an organization's own provider
cannot attach itself to an account.

### Changed — the login page asks who you are before how you sign in
The password box appears once you have entered your address and continued, rather than sitting there
from the start. That is what lets the page check whether your organization uses single sign-on
*before* offering you a credential, so someone whose company requires it is shown that rather than a
password box that was always going to be refused. Correcting your address takes you back a step.

The address is no longer looked up on every keystroke — it answered for half-finished domains,
changed the form under you mid-address, and could exhaust a shared office network's lookup budget
before anyone had tried to sign in. The instance's own provider buttons stay visible throughout, so
the page no longer changes shape while you type.

Setup instructions for both operators and organization admins are in
[docs/sso-setup.md](docs/sso-setup.md), written from configuring real Google and Entra applications
— including the one that catches everyone: the Microsoft tenant setting names the directory that
*authenticates the user*, which for personal accounts is not the directory the application is
registered in.

### Changed — image processing no longer needs a native library
Thumbnails and image measurement are now pure JavaScript, with WebAssembly decoders for webp and
avif, running on a worker thread. Nothing in the image path is a compiled binary any more, and
`better-sqlite3` is the only native module left.

A native module needs a prebuilt binary matching both the platform and the Node version; when there
isn't one the server fails at load with an error that reads like database corruption rather than a
missing image library. That class of failure is gone from this half of the product.

Format support is unchanged in practice: jpeg, png, gif, tiff and bmp decode directly, webp and avif
through WebAssembly. `.heic` still produces no thumbnail — it never did, because the image library
in use decodes AV1 but refuses HEVC.

Decoding moved off the main thread deliberately. Pure JavaScript costs about a second for a
12-megapixel photo, which in-process would stall everything else — and the thumbnail backfill walks
an entire library at startup, which is exactly how a maintenance task turns into missed heartbeats
and players marked offline. Thumbnailing is slower in wall-clock terms and no longer competes with
serving requests.

### Fixed — players that could not install an update
Three separate faults, each able to strand a player on an old version.

**Updates were written to external storage.** Where that location is absent, or exists but cannot be
written to, the download failed the instant it began — before any data arrived — and reported only
that it had failed to download or verify. The same player could be caching content perfectly well
throughout, because content goes to internal storage. Updates now go to the first location that
genuinely accepts them, starting with internal storage, and each candidate is tested by *writing to
it* rather than by asking whether it is writable — the previous check asked, was told yes, and the
write failed anyway.

**Prerelease versions were ordered as text**, so a build numbered 10 or higher sorted below one
numbered 8 or 9. A player on such a build was told it was already up to date and could not be moved
forward, while the server named the newer build as latest in the same reply. Numbers in version
names are now compared as numbers. The BrightSign host package carried the same comparison and is
fixed with it — there, a wrong answer replaces the script that starts the player.

**A readable update was refused on Android 9 and 10**, where a downloaded file's signing certificate
comes from a legacy path that can return nothing. The player now reads the signature itself before
giving up. Verification is unchanged: the certificate is still compared against the installed app,
and anything unsigned, tampered with, or signed by a different key is still rejected.

A failed update now also says which of those things went wrong, instead of one message covering
every possible cause.

⚠️ **A player already stuck cannot be rescued by this release**, because the broken path is how
updates arrive and the "Push an APK" button used it too. Such a player needs one update installed by
hand, after which it recovers on its own and stays fixed.

### Fixed — the Android player could leave a band down one edge of the screen
A panel would sometimes not fill its display, leaving a bar the exact size of the hidden system bar.
It was intermittent because it depended on whether the app was measured before or after the system
UI was hidden — the same screen could come up correct after a reboot and wrong after an app restart.
The stage is now measured from the current window and re-measured when focus changes.

Reported on an RK356x Android box, where it was compounded by an unrelated HDMI mode problem;
pinning the output resolution fixed the corruption, and this fixes the band that remained.

### Added — opt-in install statistics
ScreenTinker cannot see how widely it is deployed, because self-hosted installs are private by
design and should stay that way. A platform administrator is asked, once, whether this install will
share how many screens it runs.

The whole payload is three fields — a random instance ID, the version, and the screen count — and
nothing else: no hostnames, addresses, organization or user names, device names, content or
configuration. Settings shows the **actual payload this server would send**, generated live from its
own data, alongside what it last really sent and when, so the claim can be checked rather than taken
on trust. Turning it on reports immediately, and a blocked outbound connection is named along with
the address to allow, rather than failing silently.

Off until enabled, and both answers are remembered — declining is permanent, so the prompt does not
return after an update. `TELEMETRY_EXTRA_ENDPOINT` posts the same three fields to a collector you
run; it is **additional, not a redirect**, and independent of the sharing switch, so an operator who
wants their own numbers and nothing sent to us can set it and leave sharing off.

The random ID exists only so repeat reports from one server count as one server, which makes a
report pseudonymous rather than anonymous — the wording says so plainly. Because sharing is opt-in,
any total published from it is a floor, never an estimate of the install base. Full detail in
[docs/telemetry.md](docs/telemetry.md).

### Added — organizations may re-enable same-origin widgets, deliberately
Widget isolation removed `allow-same-origin`, which also broke embedding for sites that enforce
strict CORS. There is now an organization-level switch to put it back, behind a modal requiring a
typed acknowledgement, with a persistent banner while it is on. It needs an organization owner or
admin — a workspace admin is deliberately not enough — and the change is written to the activity
log. Contributed by @ChrisChrome.

The widget editor's **Preview is excluded** from that switch. Preview renders inside the dashboard
where the admin's session token lives, so honouring the setting there would let anyone who can
author a widget lift the session of whichever admin clicked Preview. The setting exists so
*displays* can embed origin-strict sites; a display holds a device token, an admin's browser does
not.

### Fixed — RSS tickers ran at a speed that depended on how much news there was
Scroll speed set a fixed total time for the whole strip to cross the screen regardless of length, so
a feed with twenty items was dragged past in the same seconds as a feed with one — too fast to read,
and it appeared to jump back to the start. It now holds a constant rate, so more items simply take
proportionally longer and every item scrolls fully into and out of view. Contributed by @ChrisChrome.

### Fixed — user-controlled text is escaped where it reaches the page
An audit pass over the frontend's HTML sinks, escaping the ones that receive user-controlled data.
Also here: dashboard banners no longer overlap the sidebar, shift the layout, or vanish when
switching views, and the main content no longer collapses to a narrow column.

### Added — an operations runbook
[docs/operations.md](docs/operations.md): how to deploy, verify and roll back an instance in both
shapes it runs in, what to back up first, how to upgrade Node.js safely, and the traps that are only
obvious once they have bitten you — including three from a Raspberry Pi 5 report, two of which are
not Pi-specific. A piped installer cannot really ask you anything, because the pipe is its input and
every prompt takes the default. X11 tools fail silently on Wayland, so screen blanking and cursor
hiding can be entirely absent while appearing configured. And an overlay filesystem protects an SD
card by discarding writes — safe for a player, quietly destructive for a server whose database is
written continuously.

### Changed — `better-sqlite3` pinned to 12.9.0
Preparation for a future Node.js 22 upgrade, landed separately so the runtime and the database
driver can move independently rather than as one flag day.

The pin is **exact on purpose**. 12.9.0 is the last release publishing prebuilt binaries for both
the current and the next Node major; later 12.x releases dropped the older one while still
advertising support for it. A caret range would resolve to one of those and silently turn
installation into a source build. Nothing in the query API changed.

### ⚠️ Upgrading from 1.9.33 reinstalls dependencies
This release changes `server/package.json`, so **`npm ci --omit=dev` is required, not optional** —
in both directions.

- **Upgrading**: `scripts/upgrade.sh` already runs it, and the server repairs a missed install at
  startup where it can reach the npm registry.
- **Rolling back past this release**: mandatory. Earlier builds load a native image library at
  runtime that this release removes, so rolling back the code without reinstalling leaves a server
  whose image ingest cannot load its decoder.

Docker deployments need no action either way; dependencies are installed inside the image.

### Known limitations
Deliberately unresolved, and worth knowing:

- Requiring single sign-on **clears the passwords** of members at verified domains, irreversibly
  without a reset.
- Turning that requirement back off depends on a platform administrator approving the request; if
  nobody does, the organization stays on single sign-on.
- `landing.html` still interpolates plan names into HTML without escaping. Those values come from
  the plans table rather than from end users, so it is a loose end rather than an exposure.
- `/api/provision` is limited to 5 requests per minute, so a twenty-display install day involves
  some waiting. Pre-existing and unchanged by this release.

### Thanks
This release — and a good deal of what came before it — exists because people outside the project
reported problems and sent patches. Credit was recorded inconsistently at the time, so it is
collected here rather than left scattered.

**Code contributed**

- **@ChrisChrome** — the organization-level widget sandbox toggle (#254) and the RSS ticker rate fix,
  both in this release. Earlier: the Debian player/server install script (#137) and web player
  auto-connect (#6).
- **@BlazzzPlay** — eight merged pull requests across 1.9.4 to 1.9.13: server-side preview sessions
  to work around CSP (#151), the Android hidden settings menu (#152), sending device identity on
  reconnect before pairing (#164), the dashboard version indicator and update check (#165, #181),
  authenticated thumbnail loading (#182), the server URL in the Add Display modal and the Releases
  link on the APK download page (#210), and uploads respecting the current folder (#211).
- **@a10kiloham** — boot-time thumbnail healing with ffmpeg diagnostics and packaging (#244), the
  screenshot-request verdict toast and the reverse-proxy header pitfall it documented (#243), and a
  configurable maximum upload size (#233).
- **@albanobattistella** — the Italian translation, and its updates since (#2, #145, #232).

**Reported**

- **@carloblu74** — the Raspberry Pi 5 report behind #245, which found five defects in the installer
  and kiosk launcher that nothing in this repository would have caught, because nothing here had ever
  executed those scripts on a Pi. The runbook notes above come from it.
- **@bold-media-group** — by a wide margin the largest source of field reports, across roughly fifty
  issues: the OTA rollout and version-advertising problems, event-loop lag under long uptime, video
  wall behaviour, Tizen playback regressions, and the content-loading failures that led to resumable
  downloads.
- **@Smiley-k**, **@Semetra22**, **@patrickfinardi09**, **@hapishyguy**, **@Nikhil12656**,
  **@gittyguy92** and **@Obe-BoldMediaGroup** — bug reports and feature requests across the 1.9.x
  line, including SMTP transport, playlist item scheduling, and the Android playlist-order fault
  behind #234.

Several of the hardest faults this year were found by someone running the product on hardware the
project does not own. That is worth saying plainly.

## 1.9.33

A patch off 1.9.32. The headline is a boot-time crash that could brick a display permanently — a
player that died on startup, every startup, and could not be recovered by rebooting it. The rest is
the live debug log finally working on the web player, and the playlist-skipping bug that log found
within minutes of being switched on.

### Fixed — a cached playlist could brick a display across reboots
The most serious of these. On startup the player restores its **cached** playlist and renders the
first item immediately. If that item was a video carrying a transition, it read an internal flag
before that flag's declaration had run — which in JavaScript is a *throw*, not an empty value. The
player died during boot.

The loop is what made it fatal rather than annoying: the playlist came from the display's own local
cache, so it never stayed up long enough to receive a corrected one. Every boot re-read the same
cache and died the same way. **Rebooting the player — the one remedy an operator has — did nothing.**
Recovery meant changing the player the server hands out; nothing in the dashboard would have helped.

Found on a BrightSign, but nothing about it was BrightSign-specific: any browser-based display could
have hit it. No customer display was in this state, and the one playlist that mixed video with a
transition happened to start on an image, which was luck rather than protection.

### Fixed — one broken clip could skip several playlist items
A media error scheduled a skip *per error event*, and each new skip orphaned the previous timer
instead of cancelling it, so all of them fired. Four decode errors on one clip meant four advances.
On a single-item playlist that merely replayed the same file, which is why it hid for so long; on a
real playlist it silently dropped the next three items and nothing said why.

One failure now means one skip. A clip that is still playable is no longer discarded on a stray
event, while anything genuinely undecodable is still skipped, so a broken file can never stall a
playlist. Failures also now report the actual media error instead of an anonymous "Video error".

### Added — the live debug log works on browser-based displays
The per-device **Debug logging** checkbox has always sent its command, but only the Android player
ever answered it. The panel opened on every other display and streamed almost nothing.

It now streams what the player has always been recording internally: its own log, uncaught errors
with file and line, failed downloads, and on BrightSign the host's boot report. Switching it on also
**replays what was buffered before you opened it**, timestamped with how long ago each line really
happened — so the failure you came to investigate is already on screen instead of needing to happen
again.

It matters most where there is no alternative: on a signage player there is no console to open and
no cable to attach, and this is the only way to see what the display thinks it is doing.

**Freeze** holds the view still while continuing to buffer underneath, because the moment you freeze
a log is the moment the lines explaining it are still arriving. **Copy** puts the visible capture on
the clipboard, stamped with the display and time, and works on self-hosted dashboards served over
plain HTTP where the browser clipboard API is unavailable. Errors and warnings are now coloured, so
the one line that explains the fault no longer sits in a wall of grey.

### Changed — display controls sit above the status panels
Reboot, screen on/off, launch, force update and shutdown were flush against the status cards, which
read as though they belonged to them.

## 1.9.32

A patch off 1.9.31. The headline is that a BrightSign can finally photograph its own screen; the
rest is a thumbnail library that heals itself, a Raspberry Pi installer that asks the operator
rather than the pipe, IPv6 on the dashboard, and a pairing code you can read from across a room.

### Fixed — a BrightSign can now screenshot itself, video included
That platform has never managed it. Video decodes onto a hardware plane the DOM cannot read, so the
player's in-page canvas composite came back with the content missing, and the panel truthfully but
uselessly reported *"Video is playing on the hardware plane and cannot be captured"* while playing
perfectly.

It now uses **BrightSign's own `@brightsign/screenshot` API**, which composites the video and
graphics layers — exactly the thing a canvas cannot do. The capture is written to RAM rather than
the boot flash: the remote-control view asks for one every second, and a screenshot per second
written to flash wears it out for nothing, since the file is read back and deleted immediately.

Remote control gets it for free — the live view and the screenshot button share one capture path,
so the live view now shows real video instead of a card explaining why it can't.

The long way round is kept as a fallback for firmware without the module, and its own bug is fixed
on the way: the host asked the player's diagnostic web server on a hardcoded port 80, while that
port is configurable and commonly moved (the unit this was found on serves it on 8080 with nothing
on 80 at all). It now reads the port from the registry the server is configured from.

### Fixed — per-item dayparting was silently dead on BrightSign
A BrightSign widget runs with Node integration, which puts `module` into the page's scope. Every
shared module that exported with an `else` therefore took the CommonJS branch and never assigned
its browser global — and every consumer has a silent fallback, so nothing ever complained.

The visible casualty was the transition engine, which is gated on exactly those globals and so
never initialised. The costly one was `schedule-eval`: without it the player falls back to "always
active", so **scheduled content played outside its window** on that platform, with nothing in any
log. Modules now export to both targets.

### Fixed — thumbnails that never appear, and never retry
Thumbnail generation is best-effort by contract, and three gaps made its failures invisible and
permanent: ffmpeg is a system dependency nothing surfaced (and the Docker image did not install
it), a row that missed generation was never retried, and a failed image thumbnail stored a path to
a file that was never written — which the dashboard then requested forever as a broken image.

There is now a `[MEDIA]` startup diagnostic, a once-per-boot backfill that heals old rows, ffmpeg in
the runtime image, and the phantom path is gone. Video probing moved off the synchronous spawn it
had always used: two subprocess calls with a 15-second timeout each, run synchronously, stop the
whole server for their duration — survivable for one human-initiated upload, not for a sweep
walking an entire library unattended.

### Fixed — Raspberry Pi 5 installer (#245)
`curl … | sudo bash` makes stdin the *script*, and bash has consumed it by the time any prompt
runs — so the mode menu answered itself and Player-Only could not be reached through the documented
install at all. Prompts now read the terminal.

Pi 5 on Bookworm defaults to Wayland, where `xset`, `unclutter` and `xrandr` are no-ops that log an
error and do nothing: those Pis had no blanking suppression and no cursor hiding while appearing
configured. The launcher now detects the session and branches. Chromium is told not to ask for a
keyring password no kiosk can answer, and the crash-restore surface that put a white page over the
player on every boot but the first is cleared properly. The login banner also spelled the product
name wrong.

### Added — a display's IPv6 address on the dashboard
The player only ever collected IPv4, so a v6-only panel reported no address at all and the dashboard
showed a dash for a perfectly reachable screen. Both are now reported, in their own fields, because
a dual-stack panel has both and either may be the one you need. Link-local addresses are excluded —
every interface has one and none can be dialled without a zone index.

### Fixed — the pairing code was unreadable on 4K and 8K panels
Every size on the player's setup screens was a hard-coded pixel value. A CSS pixel covers a quarter
of the screen area on a 4K panel that it does on 1080p, and a sixteenth on 8K, so the code that
fills a 1080p screen was a smudge on the wall it was installed on. Sizing is now proportional to the
viewport: identical at 1080p, twice the size at 4K, four times at 8K.

### Fixed — the screenshot button lied when it could not work
The server already answered `offline` or `unsupported`, but no dashboard sender listened, so
clicking Screenshot on an offline display showed "Screenshot requested" and did nothing. The verdict
now surfaces as a toast. Thanks to @a10kiloham for this and for the thumbnail work above.

### Fixed — CI judged the capability baselines against the wrong source
The baselines describe what an un-updated display can do, so they are checked against the shipped
source via a release tag. A shallow checkout has no tags, so the check silently fell back to the
working tree — and a release commit made the newest tag HEAD, flipping every assertion at once.
Both are fixed; the matrix is judged against the previous release.

## 1.9.31

A patch off 1.9.30 carrying the video-wall and playlist-preview work, a QA sweep that drove real
browsers and real panels rather than reading code, and the fix for a loop stall our own maintenance
was inflicting on a customer's fleet every morning.

### Fixed — a wall of portrait panels had to be built backwards (#236)
The wall canvas was secretly framebuffer space, not the wall as you see it. That is invisible while
every panel is the normal way up, and actively misleading the moment one isn't: two portrait-mounted
panels standing side by side had to be **stacked vertically** in the editor, with a pre-rotated copy
of every video, before the output came out right. It worked, but only after trial and error, and it
meant a portrait wall could never reuse existing content.
Each panel now carries a mounting rotation (0/90/180/270), the canvas means the physical wall, and
the player works out the mapping — so side by side is drawn side by side and landscape content plays
across portrait panels unmodified. Applied on the web, Tizen and Android players.
**Existing walls are untouched and need no migration.** Every wall in the field is rotation 0, which
takes the original code path verbatim — an operator who upgrades will not find a wall that was
aligned yesterday has moved. Rebuilding an existing portrait wall the natural way round is an opt-in
change the operator makes when they choose to.
While a display is a member of a wall, its per-panel rotation replaces its own Orientation setting:
the two describe the same physical fact, and honouring both turned the content twice.
### Added — a wall no longer hides its own screens (#235)
Grouping displays into a wall replaced their individual cards, so one dead panel of a four-panel
wall was invisible from the dashboard, and inspecting a single screen meant pulling it out of the
wall (re-syncing the live wall) and putting it back. The wall screen now lists its panels with live
online state and a link straight to each device's page, and the wall card on the dashboard shows a
per-member status chip. A screenshot can be requested per panel without disturbing playback.

### Fixed — the checkpointer was stalling the event loop for seconds at a time (#240)
Reported as loop lag that grew with uptime and reset on restart, with a distinctive signature: mean,
p50, p99 and max identical to two decimal places. That signature is not a fixed cost paid on every
cycle. It is what a `perf_hooks` histogram reports when a window recorded **exactly one** delay —
the mean is the raw value and every percentile returns the bucket ceiling above it. Reproducible
against the reported figures to the decimal (`record(1329070000)` gives mean 1329.07, p50/p99/max
1329.59). So the loop took one long turn that swallowed the whole sampling second, episodically.

The long turn was ours, and it is measured rather than argued. Running the real checkpointer worker
against a real WAL with one reader mid-transaction: a single main-thread write blocked for
**4,936 ms**, and the checkpoint that blocked it reported `WAL 8.8MB -> 8.8MB` — it reclaimed
nothing. `wal_checkpoint(TRUNCATE)` is the blocking form and its locks are held across
*connections*, so moving it to a worker thread in 1.9.2-patch3 took the fsync off the loop but not
the lock. It also does not throw when it cannot get those locks: it returns `busy=1` after sitting
on SQLite's five-second busy timeout. Five seconds of stalled loop for no benefit, reported as a
success.

It was reached far too easily. The rule was "escalate if the WAL grew across three consecutive 15s
runs", which **any sustained 45-second write burst** satisfies — a fleet powering on in the morning
does it daily. Escalation now needs the WAL to be in the upper half of its budget
(`WAL_CHECKPOINT_STARVATION_FLOOR_MB`, default 8) **and** to be outside a cooldown
(`WAL_CHECKPOINT_ESCALATE_COOLDOWN_MS`, default 5 min). Both gates are needed: a size floor alone
does nothing for a server whose WAL already sits above it, which was exactly the reported case.

The 16 MB high-water escalation bypasses both gates and is untouched, so *the WAL still cannot grow
unbounded*. A checkpoint that reclaimed nothing now says so in the log instead of reading like a
success.

Also softened the recovery path: when the checkpointer worker is declared unrecoverable, inline
autocheckpoint is re-armed on the main connection — a state that lasts the life of the process, and
therefore looks exactly like "degrades with uptime, a restart fixes it". It used to also run an
unconditional blocking checkpoint on the main thread on the way in; that now happens only above the
high-water mark, and the fallback state is served on `/api/status` rather than being inferable only
from a log line that may have rolled.

### Added — loop-lag telemetry that can be read correctly (#240)
The reported numbers were interpreted, reasonably, as a per-cycle cost, because nothing in them said
how many samples they were made of. `/api/status` now carries `samples` alongside the percentiles
(around 50 in a healthy second, 1 when a single turn swallowed it), `tick_gap_ms` measured on the
wall clock independently of the histogram, and `worst_tick_gap_ms` / `worst_tick_at` — monotone, so
five-minute polling can no longer miss an episode entirely. The `debug` block adds the checkpointer's
worker, fallback and respawn state.

Band semantics are deliberately unchanged: a one-sample window during a real stall is the correct
trigger for the shed valve, and suppressing it would blind the protection at the moment it is needed.

### Fixed — `device_telemetry` grew forever for any display that stopped reporting
The only trim was a per-device row cap applied on that device's own heartbeat, so a decommissioned,
swapped or seasonally-dark panel left its rows behind permanently. There is now a matching age sweep
(`TELEMETRY_RETENTION_DAYS`, default 30), per-device so it rides the existing index rather than
scanning, chunked and yielding like the status-log sweep. The default matches the uptime report's own
default window, so it cannot remove rows that report would have shown.

### Added — a playlist preview you can skip through (#239)
Reviewing item 8 of a playlist cost seven durations of waiting. The preview takes a skip/next
control.

### Added — a video playlist item defaults to the clip's own length (#237)
Rather than the generic default duration, which had to be corrected by hand for every video.

### Fixed — the dashboard preview of a rotated display (#238)
A display rotated 90°/270° was previewed the way its framebuffer is laid out rather than the way
people see it. It now matches what the wall shows.

### Fixed — three controls that did nothing, and a parity matrix that said otherwise
An audit of all four players against their shipped sources found controls a customer can press today
that change nothing. The volume slider worked on Android only: the dashboard sends
`set_volume { level: 0..1 }`, while the web player read `payload.value` and divided by 100 and Tizen
read `payload.value ?? payload.volume` — three complete, working volume implementations that could
not be driven. Correcting only the key would have been worse than leaving it broken, since
`level: 0.5` would have become 0.5%: the scale is now chosen by which key arrived, not by the
magnitude of the number.

Tizen's offline media cache could never have worked on a panel — its adapter used the deprecated
Filesystem API in three ways the IDL rules out, so `MediaCache.create()` returned null on every panel
in the fleet. BrightSign carried calls that compile and are documented to do something else. Every
fix cites the vendor document that proves it, and the linter now fails on each next time.

Four dashboard→device socket handlers had no capability gate, and a re-register could erase a panel's
recorded platform. The parity matrix and the capability baselines are now tested against the players'
**shipped** sources in both directions, so a baseline that over-claims and a player that gains a
handler without its baseline moving both fail the build.

### Fixed — a fresh panel skipped the first item of its playlist
A newly paired panel always learns its playlist before the media arrives, so the 3-second content
re-check is what really begins playback — and it advanced *past* the index already seeded for a
playlist that had not started. The first pass ran 1, 2, 3, 0, and item 1 appeared only after the list
wrapped. Reproduced on the emulator on every fresh pair.

### Fixed — a rotated wall panel screenshotted as a black rectangle
The mounting rotation introduced with #236 is the first real rotation on an ancestor of the video
surface, and the screenshot compositor pasted the frame with an axis-aligned rectangle — so on a
rotated panel it landed outside the capture bitmap and the dashboard received plain black. A panel
that looks dead while it is playing perfectly is the worst thing a diagnostic can say.

### Fixed — the service worker claimed credit for offline widgets it never sees
`sw.js` said its cache-first widget branch was what kept a widget rendering with the network gone. It
is not: the player mounts
widgets in an iframe sandboxed without `allow-same-origin`, making it an opaque-origin client that a
service worker does not control. Measured, not reasoned — five mounts over 25 seconds of real
playback left zero widget entries in the cache.

### Fixed — CI judged the capability baselines against the wrong source
The baselines describe what an un-updated display can do, so they are checked against the shipped
source via the latest tag. The default shallow checkout has no tags, so the lookup found nothing and
the suite silently fell back to the working tree — where a player's payload bug had just been fixed,
making the build demand a baseline change for displays that cannot possibly have the fix yet. Green
locally, red in CI, for a reason visible nowhere in the diff. The test job now fetches tags, and the
bidirectional assertions skip rather than invert when there are none.

## 1.9.30

A patch off 1.9.29 carrying two fixes for faults that are live and silent. Both were found by a QA
pass driving real browsers rather than by reading code, and both fail in the direction that leaves a
screen dark with nothing in any log.

### Fixed — a missing media file answered 200 with the dashboard, cached for a month
`express.static` calls `next()` on a miss and the only thing downstream was the SPA catch-all, so
`GET /uploads/content/<gone>.mp4` returned **200 OK, `Content-Type: text/html`**, 15KB of
`index.html`, under the `public, max-age=2592000, immutable` header the mount had already set on the
way in.

For a player that is the worst possible answer. Every downloader in this product treats 200 as
success, so a panel stores the HTML page **as the video**, caches it for a month, and renders a black
frame. Android's cache validates the byte COUNT against `Content-Length`, not the content type, so a
correctly-sized page passes the integrity check and is promoted as a valid asset.

It is reachable exactly when it hurts: a content replace writes a new randomly-named file and unlinks
the old one, so any snapshot still pointing at the old name asks for a file that is gone. A miss now
terminates in a 404 with no cache header — `immutable` is a promise about a file that exists.

### Fixed — an empty playlist wiped a display's entire offline library
The player asks the service worker to hold its current media and to drop anything else. An empty list
was honoured as "drop everything" — and `assignments: []` is what the server sends for a device
between playlists, for a playlist never published, and from inside the `catch` when a stored snapshot
fails to parse. Reproduced: three cached assets, one empty payload, cache emptied.

That is only survivable while the uplink is up, which is precisely when the offline cache does not
matter. A cache kept too long costs disk the quota reclaims anyway; one dropped at the wrong moment
is a dark screen with no way back. An empty list is no longer a prune instruction.

## 1.9.29

The release candidates 1.9.29-rc1 through rc5 are folded in here; the entries below record what
changed since 1.9.28 in the form it actually ships. Two of these were found only by driving real
hardware and a real browser, and neither could have been caught by a test in this repo.

### Fixed — the web player's offline cache was switched off at the URL everyone uses
A service worker's default scope is its own directory, so `/player/sw.js` could only control
`/player/` **and below** — which does not include `/player` itself, the URL the dashboard shows and
the one panels are configured with. Registration succeeded, logged success, and then controlled
nothing: no shell cache, no content cache, no offline playback, and no error to notice.

### Fixed — screens went black on a bad link instead of playing cached content
The offline playback path was never the problem: the cache could never be **filled**. Every download
began at byte 0 and the partial was discarded on any interruption, so an asset larger than one
uninterrupted transfer was re-fetched forever. Downloads now resume, with `If-Range` and a 416 guard
so a changed or over-long asset can never be spliced.

### Added — every player caches media for offline playback
Tizen caches the media itself now, not just the playlist; the web player (and BrightSign) accumulate
in resumable chunks driven by the playlist rather than by playback. Content carries a revision, so
replacing an asset reaches displays that already hold the old bytes — previously it could not, ever.

### Added — players declare what they can actually do
Each player reports its real capabilities at registration and the dashboard stops offering controls
that cannot work. A display that declares nothing keeps its per-platform baseline, so nothing in the
field loses controls on upgrade.

### Fixed — the BrightSign host scripts were written against Roku's API reference
BrightScript is Roku's language and the two references read alike, so calls to objects that do not
exist looked exactly like calls to ones that do. A string literal that stopped the script compiling,
an existence check that could never return true, and a self-update path that could never mark a
package applied — all corrected, and guarded by a checker, since nothing in CI can run BrightScript.

## 1.9.29-rc5

### Fixed — the BrightSign host scripts were written against Roku's API reference
BrightScript is Roku's language, the two references read almost identically, and nothing in CI can
run either — so a call to an object that does not exist looked exactly like a call to one that does.
Found by auditing against BrightSign's published reference after a consultant's deployment failed,
and verified on an XT245.

- **A string literal stopped the whole script loading.** `"{""width"":"` is not an escaped quote;
  BrightScript has no escape sequences, so it is three adjacent literals with no operator between
  them. The compiler rejects the entire file — `ScriptLoadError: Syntax Error (compile error &h02)`
  — which is not a broken feature but **no player at all**, on a display showing nothing.
- **`MatchFiles` was called with a path as both arguments.** It takes a DIRECTORY plus a pattern and
  returns nothing when the pattern contains a separator, so the existence check could never return
  true for any file on any player. That is the reported failure: `no autorun.zip on any volume`
  printed while `dir SD:` listed it. It also silently disabled the entire self-update path.
- **Roku objects that do not exist on BrightSign**, each quietly disabling a feature: `roFileSystem`
  (~20 sites — an update could never be marked applied), `roMessageDigest` (verification returned
  false unconditionally and burned the retry counter), `PostFromStringWithRetry` (a snapshot request
  raised "member function not found" from inside the event loop and took the player down).
- **`Unpack()` deletes everything already in its target directory.** Unpacking an update to the
  volume root would have erased the player's provisioning and its whole content pool as a side
  effect of a routine upgrade. It now stages to a directory of its own and never overwrites
  `screentinker.json`.
- Rotation moves to `SetScreenModes()` (`SetMode()` takes one argument) and fires only on a real
  change, because that call reboots the player.

`server/test/brightscript-api-surface.test.js` guards all of it — a deny-list of Roku APIs plus the
argument shapes and literal forms that compile and then do nothing.

### Fixed — a player that could not cache was telling the fleet it could
A real BrightSign exposes `navigator.serviceWorker`, passes an `'serviceWorker' in navigator` check,
and then never even fetches the worker: its runtime refuses to register one. It advertised
`offline.cache` while unable to cache a byte. The capability is now claimed only when a worker is
genuinely in control, and a refused registration reports itself to the server instead of a
`console.warn` on a display nobody has a console for.

### Fixed — storage paths assumed a card slot that may not exist
`StorageRoot()` knew only internal flash and SD. Fitting real storage to a flash-booting player and
moving the deployment onto it resolved every derived path — the offline page, the widget's local
storage, the update paths — to a slot with nothing in it. It now probes in the order the OS itself
searches for an autorun script. The widget's `storage_path` is likewise an absolute path on the boot
volume rather than a bare `/cache`, which carried no drive specifier and so had nowhere to persist.

## 1.9.29-rc4

### Fixed — the web player's offline cache was switched off at the URL everyone uses
A service worker's default scope is its own directory, so `/player/sw.js` could only ever control
`/player/` **and below** — which does not include `/player` itself. The player is served at all
three of `/player`, `/player/` and `/player/index.html`, and `/player` is the one that gets used: it
is what the dashboard shows and what gets typed into a panel. On that URL registration *succeeded*,
logged "Service Worker registered", and then controlled nothing at all: no shell cache, no content
cache, no offline playback, and no error to notice.

Registration now asks for scope `/`, and the server sends `Service-Worker-Allowed` to permit it.
Both halves are load-bearing — without the header the registration does not narrow, it fails
outright. Found by driving a real browser at the player; no unit test could have seen it, because
the bug lived entirely in the relationship between a URL and a header.

### Fixed — screens went black on a bad link instead of playing cached content
Reported from a one-bar 5G site. The offline playback path was never the problem: the cache could
never be **filled**. Every download attempt started at byte 0 and the partial was deleted on any
interruption, so an asset larger than one uninterrupted transfer was discarded and re-fetched
forever — minutes of progress thrown away, back off, repeat. With nothing cached, the player showed
its waiting state, which from across a room reads as a black screen.

Downloads now resume: an interrupted transfer keeps its partial and asks for the rest with `Range`.
Two ways that could corrupt a cache, both closed — `If-Range` makes a changed asset come back as a
full body (restart) rather than a spliceable tail, and a partial longer than the asset is discarded
on a 416. Bytes are kept only where they can be built upon: with no validator there is no safe
resume, so the partial is dropped and the attempt backs off as the failure it is.

### Added — every player now caches media for offline playback
- **Tizen** cached nothing but the playlist, so a panel came back from a reboot knowing exactly what
  to show and fetched every frame of it from a server that was not there. It now caches the media
  itself to `wgt-private`, resumable, with the transfer asynchronous so a stalled chunk cannot
  freeze the player. `offline.cache` is declared at runtime rather than assumed: a build with no
  writable private storage still says nothing.
- **The web player** (and BrightSign, which runs it) stored only what a single `fetch()` happened to
  complete — nothing at all on a marginal link. It now accumulates in resumable chunks, driven by
  the player's playlist rather than by playback, so the prefetch does not compete with the video on
  screen for the same scarce bandwidth.

### Fixed — replacing an asset could never reach a screen that had already cached it
`PUT /api/content/:id/replace` changes an asset's bytes under a stable id, and every player caches
by that id — so the new bytes could not reach a panel that already held the old ones. Not "until the
next refresh": never. Content now carries a revision, stamped onto each item at send time, and every
player keys its cache on it. The same send-time refresh fixes a second bug: a replace writes a new
randomly-named file and unlinks the old one, so the filepath baked into a published playlist
snapshot pointed at a **deleted** file, and web panels 404'd on that item until somebody thought to
republish. The route now also pushes to affected devices, which it never did.

Superseded copies are reclaimed rather than left for the quota: the player declares the complete set
of media it needs and the worker drops everything else.

### Added — capability declaration across all four players
Each player declares what it can actually do at registration, and the dashboard stops offering
controls that cannot work on that hardware. An absent declaration falls back to a per-platform
baseline, so the displays already in the field keep their controls rather than losing them the
moment this ships.

## 1.9.29-rc3

### Fixed — autorun.zip could not be opened by a player
Reported from a real automated deployment: the rc2 archive reached the player and was rejected as
invalid. Two causes, both ours.

- **The archive must be STORED, not compressed.** The player bootstrap extracts `autozip.brs` by
  itself before any script runs, and `roBrightPackage` supports a specific set of methods, of which
  "no compression" is the universally safe one. Both builders now store — and the server-side
  package builder had been using maximum deflate, so **every self-update package it produced would
  have failed the same way**, silently and in the field.
- **`roBrightPackage`, not `roUnzip`**, is the supported reader. Converted in `autozip.brs` and in
  the self-update path.

Both builders now assert the property instead of trusting the flag: the build script refuses a
compressed member, and a test walks the archive's local file headers. A compressed package uploads,
downloads and deploys perfectly and only then fails to open, which reads as a broken deployment
rather than a broken zip.

`autozip.brs` also adopts the shipped volume-discovery pattern — probe `USB1:`/`SD:`/`SSD:`/`FLASH:`
for the archive rather than guessing, since a player may boot from internal flash.

### Fixed — muting never reached a YouTube item
A YouTube item is a cross-origin iframe, so `el.muted` reaches nothing. The two browser-family
players failed in opposite directions: the web player consulted autoplay policy and nothing else, so
an item muted in the admin console **played with sound** and a wall follower blared alongside its
leader; Tizen hardcoded `mute=1`, so YouTube there was **permanently silent** and no toggle could
change it. Android was already correct. The rule now lives once in `server/lib/media-mute.js`, and
the unmute prompt no longer appears on an item an operator deliberately muted.

### Fixed — screenshots reported success while sending blank frames
Capture marked itself successful because the draw did not throw. On a hardware plane
`drawImage(video)` returns a fully transparent image and throws nothing, so the dashboard showed a
dead screen while the panel played perfectly. Capture is now proven by an alpha probe, so a genuine
fade-to-black still reads as captured.

### Added
- **BrightSign native synchronisation**, wired end to end and chosen per group, reusing the existing
  leader election. A group whose leader is offline falls back to the clock protocol rather than
  waiting for an announcement that never comes.
- **Real telemetry and hardware identity** — temperature, player storage, model, OS version, serial
  and output index — instead of a block of nulls and a `wifi_ssid` of "Web Player" on a PoE
  appliance.
- **Offline content caching** with correct range-request handling, and a **package self-update**
  whose version is stamped into `autorun.brs` at build time — unstamped, a player applies an update,
  still reports the old version, and is offered it forever.
- **Command parity**: real `reboot`, real display blanking, and `set_volume` on BrightSign.

### Removed
- The `user_agent` fallback in BrightSign detection. `devices` has no such column, so the branch was
  unreachable and passed only in a test that fabricated the field.

## 1.9.29-rc2

Fixes for three things rc1 only revealed once it was deployed and pointed at real hardware.

### Fixed
- **The player assets 404'd in a container.** `/player/st-bridge.js` and `/player/st-sync.js` are
  served from `../brightsign` so the copy the player loads can never drift from the copy on the
  player's own storage — but the Dockerfile never copied that directory into the image, so both
  routes worked from a dev checkout and failed in Docker. Note how this fails when the route is
  absent entirely: the SPA fallback answers **200 with `text/html`**, so the browser gets a page
  where it expected JavaScript and the bridge silently never exists.
- **A BrightSign kept re-pairing on every boot.** The bridge persisted `device_id` but not
  `device_token`. The server authenticates a claim to an existing display with the token, so an id
  presented without one reads as a brand-new player and gets a fresh device row.
- **A BrightSign was labelled "Web Player".** It runs the same web player, so `client_type` is
  `player` and the device view fell through to a hardcoded label — indistinguishable from a
  browser tab, for a dedicated signage appliance.

### Added
- **`autorun.zip` — a single-file player installer**, attached to every release and built by
  `scripts/build-autorun-zip.sh`. Drop it on the root of a player's storage and power-cycle.
- **Booting from internal flash.** A player runs `FLASH:/autorun.brs` with no card present at all,
  so a failed card slot no longer ends a player's life. Confirmed on an XT245 with a physically
  dead microSD interface.

## 1.9.29-rc1

**BrightSign port.** The player on BrightSign is the ordinary web player running in an
`roHtmlWidget` — that part already worked. This release adds the host around it, which covers what a
page cannot do for itself, and a per-group choice of synchronisation protocol.

Release candidate: cut for testing on alpha, not for production fleets.

### Added
- **`brightsign/autorun.brs` — a supervised host, not a URL wrapper.** It owns the widget lifecycle,
  because a page-initiated `location.reload()` does not reliably bring an `roHtmlWidget` back: a
  deploy on 2026-07-28 reloaded every connected player and the BrightSign was the only one that never
  returned. The page now posts `{type:"restart"}` and the host rebuilds the widget. It also retries
  `load-error` with backoff, falls back to a local page, and runs a heartbeat watchdog that catches a
  page which loaded fine and then wedged — the case `load-error` never reports.
- **`brightsign/st-bridge.js` — the page's half of that contract**, over `@brightsign/messageport`.
  Registry-backed identity (the registry outlives `localStorage` on this platform),
  restart-instead-of-reload, heartbeat, and sync-backend reporting. Every method degrades to a no-op
  off-platform, so it is served to every player rather than gated on a user agent.
- **`brightsign/st-sync.js` — native SyncManager support.** Frame-accurate video sync between
  BrightSign players via `setSyncParams` on the standard `<video>` element.
- **`server/lib/sync-backend.js` — whose protocol a group runs.** `auto` picks BrightSign's native
  sync when every member is a BrightSign and ours otherwise. Native sync selected for a mixed group,
  or for players on different subnets, downgrades and reports why: BrightWall is multicast and
  cannot cross networks, and a half-synced group looks perfectly healthy on the dashboard while one
  panel drifts alone.
- **Boot from internal flash.** A player will run `FLASH:/autorun.brs` with no card present at all,
  confirmed on an XT245 whose microSD interface is physically dead. `StorageRoot()` probes for it and
  falls back to `SD:`, so a failed card slot no longer ends a player's life.

### Changed
- The web player restarts through a single `restartPlayer()` path instead of four separate
  `location.reload()` call sites. Off BrightSign the behaviour is unchanged.
- Storage keys carry a per-output suffix so a dual-output player's two widgets, which share an origin
  and one `localStorage`, cannot collapse into a single device row.

## 1.9.28

**Platform-wide QA sweep — 25 fixes.** Findings from an audit of the Android player, the browser and
Tizen players, and the server and dashboard, plus the issues a customer reported on #234 while
testing. Several are data-loss or isolation defects reachable by an ordinary user doing an ordinary
thing.

### Fixed — data loss and isolation
- **Saving a layout no longer destroys zone bindings and schedules.** Zones were deleted and
  re-inserted with the same ids, on the assumption that reusing an id preserved what pointed at
  them. It does not: SQLite runs referential actions on the DELETE, so every multi-zone playlist item
  was un-assigned (`ON DELETE SET NULL`) and every zone-bound schedule was permanently deleted
  (`ON DELETE CASCADE`). Nudging one zone by a pixel did this, and returned 200. Zones are now
  diffed; only genuinely removed zones are deleted, where those cascades are correct.
- **Schedules that outlive a deleted device group keep their workspace.** The conversion INSERT
  omitted `workspace_id`, so converted rows were invisible in the list and calendar, undeletable
  (403), and still fired every 60 seconds. A boot migration repairs rows already orphaned.
- **A saved device snapshot only applies inside the workspace it was taken in.** The lookup keyed on
  the hardware fingerprint alone, so a panel deleted from one workspace and paired into another
  inherited the first workspace's playlist and blocked flag.
- **Overlay pushes are held to the same write check as every other fleet action.** The three PiP
  routes carried only a token-scope check, which is a deliberate pass-through for dashboard sessions.
- **A schedule's zone is checked against the caller's workspace** — the one polymorphic reference
  missing from the existing validation.
- **Relayed playback progress is stamped with the authenticated device**, rather than trusting the
  id in the payload.

### Fixed — Android
- **Per-item scheduling works on Android 7.** `java.time` is API 26 and `minSdk` is 24 with no core
  library desugaring, so dayparting threw `NoClassDefFoundError` — an Error, which sailed past the
  deliberate fail-open guard, aborted the playlist update before content downloaded and then cleared
  the cache. Those panels sat on "waiting for content" and a reboot did not help. Verified on a real
  API 24 image.
- **A slow image decode can no longer strand a screen.** A remote image that finished after the
  playlist moved on mounted itself over the current item and called `exoPlayer.stop()`, landing in
  `STATE_IDLE` where no advance is ever scheduled.
- **The playlist and OTA checker stop when the Activity is destroyed.** Both kept running on the main
  looper, so every relaunch left a second controller reporting playback — inflating Reports — and
  another OTA checker whose install receiver was never unregistered.
- **A server rejection is handled once**, and a transient reclaim-settle hold no longer wipes the
  offline cache and jumps to pairing. Two handlers were assigned to the same callback; the later
  silently replaced the one that surfaces the server's reason.
- **Widget edits reach multi-zone layouts**, and a zone whose video fails recovers instead of going
  black permanently.

### Fixed — players
- **The web player notices layout and zone changes.** Editing zones or moving an item between them
  was judged "unchanged" and never reached the screen — the same defect fixed on Android, still live
  on web. Tizen already handled it.
- **Replacing the only item of a one-item playlist works.** The change was deferred until "the next
  advance", but single-item rendering deliberately never advances, so the old content played forever.
- **Leaving a sync group or a video wall re-renders** instead of freezing on the current clip.
- **A group-synced screen shows the idle card** when every daypart has closed, instead of looping the
  last in-window item out of hours.
- **The suspended-account card no longer breaks the player.** It replaced the status overlay,
  destroying an element every later status update wrote to — so the player reported itself crashed
  every few minutes and could be stranded on a stale card with no retry timer.
- **A zone video that fails now recovers** on web as well as Android.

### Fixed — dashboard and content
- **Editing a content item no longer rewrites types the dropdown cannot represent.** Opening a
  YouTube item and pressing Save turned it into an MP4 — a dead slide on every screen, and
  unrecoverable from the dialog.
- **Hand-written text widgets render at the size they were written.** Every `px` font size was
  converted to `vw` to rescue legacy designer output, including markup people typed themselves:
  `font-size:16px` became 2.8px on a 1080p screen.
- **Text taller than the screen is no longer silently clipped** — a text widget can now shrink to
  fit, scroll, or clip, defaulting to shrink (a no-op when the content already fits).
- **Eight dashboard views stop reporting success for refused requests.** Their local fetch helpers
  resolved on any status, so a 403 showed a success toast and the UI kept displaying a value the
  server had rejected.
- **Deleting a playlist tells the screens showing it**, rather than leaving the content up.
- **The onboarding checklist no longer counts a field no player reads**, which told operators
  "content assigned" while the screen showed "waiting for content".
- **An empty `device_info` no longer wipes 17 device columns.** The browser player's refresh-register
  sends `{}` every five minutes, and a blind full-row overwrite nulled version, resolution, OTA state
  and capability flags — degrading exactly the client family that cannot be inspected any other way.

### Fixed — scheduling
- **The calendar draws a recurring schedule on every day it actually fires.** A Mon-Fri rule drew as
  Mondays only, or as nothing at all if it had been created on a weekend, and a schedule started more
  than a year ago drew nothing — while the engine ran all of them correctly the whole time.
- **A recurring schedule respects its start and end dates.** The engine compared weekday and time
  only, so a campaign set to finish weeks ago kept running. ⚠️ This changes live behaviour: any
  recurring schedule past its end date will stop.
- **A content-only schedule now puts that content on the screen.** `content_id` was stored, validated
  and read by nothing, while the calendar drew a block labelled with the filename as confirmation. It
  now gets a playlist holding that item.

### Added
- **Per-display pre-release channel.** Publish `ScreenTinker-beta.apk` with a declared version
  alongside the stable APK and send it only to displays you choose; untick to move a display back.
  See the README.

## 1.9.27

**A real pre-release channel: publish a second APK and choose which displays get it.**
1.9.26 added a per-display opt-in, but it was passive — it stopped a sideloaded test build being
reverted, while the build itself still had to be installed by hand on every display. This makes the
opt-in mean something the server can act on.

### Added — beta channel
- **A second APK slot.** Put `ScreenTinker-beta.apk` beside the stable one and it is served only to
  displays with **Accept pre-release builds** ticked. Everyone else continues to get the stable APK,
  unchanged.
- **The beta build must declare its version**, in a sidecar `ScreenTinker-beta.apk.version` holding
  just the version (e.g. `1.9.27-rc1`). This is not optional and it fails closed: a beta with no
  declared version — or an unparseable one — does not activate the channel at all, and opted-in
  displays keep getting stable. The server cannot infer it (stable's version is the server's own
  constant because the two ship together, and reading it from the APK means parsing binary
  `AndroidManifest.xml` on the request path), and advertising a version that does not match the
  bytes served is exactly the condition that produces an update loop.
- **The check and the download resolve the channel identically**, and fall back to stable
  identically, so `apk_size` always describes the bytes actually delivered. An unrecognised channel
  serves stable rather than failing.
- **No player update is required.** The client already fetches whatever `download_url` the server
  hands back, so displays already in the field can be moved between channels from the dashboard.

### Fixed — switching back off a beta
- **Unticking the box now actually moves the display.** Stable is semver-*older* than the beta it
  replaces, so the ordinary "never offer a downgrade" rule stranded the display and unticking would
  have been another silent no-op. It is now offered the release build, reported as `channel-return`.
- The return requires **evidence that the display was actually served the beta channel**
  (`devices.ota_channel_served`, written once when it changes rather than on every check). Returning
  every non-opted-in display that happens to run a pre-release would have dragged existing testers
  back to stable the moment their server upgraded — the precise harm the opt-in exists to prevent.
  A tester who is ahead of the server on a build of their own is left alone, as before.

> **Cut beta builds with the same `versionCode` as the stable release they branch from.** Android
> refuses to install a lower `versionCode`, so a beta numbered above stable can be installed but
> never returned without uninstalling the app — which loses the display's pairing. Equal numbers
> install in both directions, and that is what makes switching back physically possible.

Verified end to end against a live server with two real signed APKs: stable served 1.9.26, beta
served 1.9.27-rc1, an unknown channel fell back to stable, deleting the version file deactivated the
channel mid-run, and the opt-in → serve → switch-back lifecycle produced `offer`, `up-to-date` and
`channel-return` in order.

## 1.9.26

**Android playback fixes for #234, and a way to hand someone a test build without it reverting.**
The YouTube fault below was not specific to the reporter: any playlist containing a YouTube item
stopped rotating at that item, on every Android display, indefinitely.

### Fixed — Android playback
- **A YouTube item now ends on its configured duration.** It never ended at all: images and widgets
  get a timer, ordinary videos end on playback completion, and a YouTube link is played by loading
  an embed into a WebView — which reports no completion, and had no timer armed for it. The item's
  `duration_sec` was passed to the player and never read. The web and Tizen players already timed
  YouTube off its duration; Android was the only player that did not, so this restores parity rather
  than inventing behaviour. Local and remote video are untouched and still end on completion, so
  clips are not cut short.
- **A playlist change is no longer stranded behind an item that never ends.** #157 defers a change
  when the item on screen is dropped from the new list, applying it at the next advance. With a
  YouTube item that advance never came, so assigning a different playlist appeared to be ignored.
  Two guards: an **empty** list is never deferred (clearing a playlist is an operator saying stop,
  not an item rotating out), and a deferral now has a 60-second deadline so no future item type that
  ends on a callback can strand one again.

Verified on an Android 12 emulator against the reporter's exact shape (a 5s image and a long YouTube
video set to 10s): thirteen clean cycles at exactly the configured durations, a playlist swap
applying immediately while the YouTube item was on screen, and a clear stopping playback entirely.

### Fixed — "No playlist" did nothing
- **A display's playlist can now actually be cleared.** The dashboard offered a *No playlist* option
  whose handler discarded the selection (`if (!newPlaylistId) return; // Don't allow deselecting for
  now`) — no request, no change, no error. The guard was honest about why: there was no way to do it.
  `PUT /devices/:id` has never read `playlist_id`, and `POST /playlists/:id/assign` can only set one.
  New `DELETE /api/devices/:id/playlist`, device-scoped because there is no playlist to authorize
  against when clearing, gated by the same ownership check as every other device mutation. Clearing
  an already-clear display is a no-op success, and the empty playlist is pushed to the device so the
  screen stops rather than holding the old content.

### Added — per-display pre-release opt-in
- **"Accept pre-release builds"**, a checkbox beside the existing self-update toggle
  (`devices.ota_beta`, default off). Handing someone a test build was a trap: a prerelease sorts
  *below* its own release (`1.9.25-fix234d` < `1.9.25`), so a sideloaded display asked for updates,
  was correctly told the release was newer, and updated itself straight back off the build it had
  been given — same versionCode, so Android installed it without complaint. Silent, within minutes.
  It cost the #234 reporter an evening of testing code that had already been replaced under them.

  Narrow where it should be: it holds only a prerelease of the core already installed. A plain
  release, a `-patchN` build, an upgrade to a newer core, and a display ahead of the server all
  behave exactly as before, and a fleet that never sets the flag is unaffected. Wide where it must
  be: an opted-in display is exempt from the `superseded-prerelease` guard, which would otherwise
  pin a tester on an old build permanently — opting in must never mean never updating again.

  Note this is an opt-out of being reverted, **not** a second distribution channel: the server still
  serves one APK, so a beta build is still installed by hand.

### Documentation
- The published API reference had drifted to **1.9.0** while 1.9.25 shipped, because
  `bump-version.sh` updated every other version source and not `docs/openapi.yaml`. It now does, and
  a contract test fails if the two diverge.
- A device's two network addresses are documented and told apart — `ip_address` is the public/WAN
  address the server observed on connect, `local_ip` is the display's own LAN address as reported by
  the player — along with the rest of the telemetry block, none of which was in the spec despite
  being returned. `wifi_ssid`'s `"permission"` value is documented as a sentinel, not a network name.
- README catch-up: the public API, why a display might not self-update, what a delete-and-re-pair
  restores (including that a block deliberately survives it), hidden plans, and the optional location
  permission behind the Wi-Fi network name.
- **CHANGELOG backfilled for 1.9.3 through 1.9.25**, which had no entries at all. `bump-version.sh`
  now warns when a release is cut without one.

## 1.9.25

**Android playback and account-admin fixes.** Closes #234 — a playlist that only ever showed its
first item — plus the registration loop feeding it, and three issues found by the same reporter in
an afternoon of testing.

### Fixed — Android playback (#234)
- **A playlist no longer restarts at item one every time the Activity is rebuilt.** `PlaylistController`
  is owned by `MainActivity`, so each rebuild handed it a fresh, empty instance; the playlist then
  arrived, looked like a first load, and playback began from index 0. On a device rebuilding at every
  item boundary the second item held the screen for ~135ms — invisible, which is why it read as "only
  one item plays" rather than "it glitches". Playback position now lives outside the object being
  rebuilt and resumes if the save is recent (cold starts, stale saves and shrunk playlists all still
  begin at item one).
- **A player no longer re-registers itself once per playlist item.** Every advance asked for a
  playlist refresh, and a refresh emits a full `device:register` — so a 10-second image re-registered
  six times a minute, per device, forever, each one running the whole identity path and pushing a
  playlist back down. The heartbeat already refreshes every 60s, so the per-item call was duplicating
  a pull that happens anyway. Measured on the reproduction: 9 registrations for 9 plays → 3.
- **A leaked callback no longer relaunches the app in a loop.** `ProvisioningActivity` left its
  service callbacks attached after pairing, so later events re-entered a finished activity and
  restarted it — a white flash on every cycle, since Android 12+ draws a splash screen on each
  relaunch. Measured: 240 activity starts in 180s → 0.

### Fixed — account administration
- **Unblock now sticks.** Per-device settings are keyed to the hardware and deliberately restore
  `blocked` across a delete + re-pair, so a block cannot be shrugged off by deleting the display.
  Unblock only ever cleared the live copy, so the saved copy put the block straight back on the next
  re-pair and there was no way out from the dashboard. Unblock now clears both; blocking still
  survives a re-pair, which is the property that made this worth getting right.
- **A refused device says why.** A blocked panel sat on "Connecting to server" with nothing surfacing
  the server's rejection.

### Added
- **Every plan is visible to platform admins,** with how many accounts, organizations and displays
  are on each, plus a flag for accounts pointing at a plan that no longer exists. A plan hidden from
  the public pricing page was previously invisible to the operator too.
- **Player permissions can be reviewed and revoked from the setup screen.** Each row stays visible
  once granted and becomes *Manage*, instead of disappearing and leaving no way back.

## 1.9.24

**OTA control for managed panels.** Everything here is about not stranding a display: an operator
override, a retry budget that reflects what a retry actually costs, and a stand-down that only fires
when it should.

### Fixed — OTA
- **Self-OTA now stands down only for a genuine foreign device owner.** The check was broad enough
  that a stock Android panel with no MDM at all logged "self-OTA stands down" and stopped updating.
- **`OTA_ALLOW_MANAGED_DEVICES`** lets an operator override the stand-down when they run an MDM that
  does not distribute the player. Off by default. See the README before enabling — it does not grant
  the ability to install silently.
- **The install retry budget went from 3 attempts to 40, and flagging moved to 3.** Telling an
  operator a panel needs a human and giving up on that panel are separate decisions, and they were
  wired to the same number. A retry is nearly free — the APK is downloaded and signature-checked once
  and reused from cache, so later attempts pull no bytes. Past the budget it settles to about one
  attempt a day, indefinitely; a new version clears the count.
- **"Force update" is now actually forceful, and reports back.** It ignores the back-off, the attempt
  count and the MDM stand-down, and says what happened — including "already up to date", which used
  to return in silence and made a working button look broken.

### Fixed — playback
- **A wipe hands the frame back cleanly at the end,** instead of briefly revealing the outgoing image
  through the transition surface.
- **Turning off follower mode re-arms self-advance,** so a display taken out of a synchronized group
  no longer freezes on whatever was on screen.

## 1.9.23

**Scheduling on a touchscreen, and internationalization.** The weekly calendar becomes directly
manipulable, and a large batch of user-facing strings that were never translated go through `t()`.

### Added
- **The week calendar is directly manipulable** — drag and resize blocks, with grab targets big
  enough for a finger, gestures that work on a touchscreen, pointer handlers bound once rather than
  per render, and a single-day view for when a week will not fit.
- **Schedules that run past midnight draw correctly.**
- **The calendar opens on the working day** and explains what it is for.
- **Empty states tell you what to do next,** based on what the account actually contains.
- **`MAX_FILE_SIZE` is parsed properly** (bytes or a `2GB` / `1500MB` suffix), and the README
  documents the reverse proxy and CDN limits that cap an upload independently — raising the app limit
  alone often changes nothing (#233).
- **An opt-in browser smoke test,** deliberately kept out of `npm test`.

### Fixed
- **Untranslated keys are no longer shipped as user-facing text.**
- **Teams says it is switched off** rather than showing an empty list.
- **Proof-of-play attributes a widget play to the widget that played.**
- **Members is in the nav,** titles reveal on touch, and a stale heartbeat no longer kills a live
  socket.
- **A player re-establishes a socket the server closed.**

## 1.9.22

**Player identity.** Two panels running the same build could collapse into one dashboard row.

### Fixed
- **Each player install gets its own identity.** The web player's fingerprint was derived from
  hardware characteristics alone, so two identical panels produced the same value and merged into a
  single device row. Identity is now per install.
- **A screen-only panel can clear its identity from the URL,** giving a way to split a panel that had
  already merged.
- **Crash reports record where a player crashed,** not only what it said.

## 1.9.21

**Measurement fixes.** Small, all about not lying in the numbers.

### Fixed
- Event-loop lag reports zero for a window with no samples, instead of a stale figure.
- Auth rate-limit rejections are recorded, so they can be measured rather than inferred.
- A device fingerprint is only stored against a device that still exists.

## 1.9.20

**Scheduling across a fleet, and alerting that does not repeat itself.**

### Added
- **Every screen's schedule on one calendar,** rather than one screen at a time.
- **A schedule is stored in the timezone its screen runs in,** so a fleet spanning timezones behaves
  the way an operator means it to.
- **An unpaired player can be recovered without a keyboard** — relevant on signage hardware with a
  remote and no text input.
- **A BrightSign capability probe.**
- Italian translation updated (#232).

### Fixed
- **One alert per outage** instead of one per dedup window.
- Kiosk style values are validated as CSS rather than as HTML.
- A device's OTA rate state is cleared once it proves its identity.

## 1.9.19

### Fixed
- Proof-of-play resolves content references rather than trusting a reported id.
- `sharp` updated to 0.35.x, and the corrupt PNG fixture that update exposed was repaired.

## 1.9.18

### Fixed
- **Device serialization is scoped to what each endpoint actually needs,** rather than returning a
  whole device row everywhere.
- **A solo widget stays mounted** and sizes its keyboard to the viewport.
- Weather-radar example: the map stays centred and bounded, and counts only the warnings on screen.

## 1.9.17

### Added
- **Self-service password reset.**

### Fixed
- **A pairing code expires on device liveness, not row age,** so a slow setup no longer runs out of
  time while the panel is sitting on the code.

## 1.9.16

**Hardening pass.** Findings from an internal auth/authorization review, described here in the same
neutral terms as the commits: this is a public repository and detail that only helps an attacker adds
nothing for an operator deciding whether to upgrade. Upgrade.

### Security / hardening
- Break-glass admin recovery is backed by a revocable, auditable grant.
- Access-gating six-digit codes are generated with a CSPRNG.
- The screenshot route is authorized against the device's workspace.
- Password login is bounded per account, not only per IP.
- The unauthenticated telemetry store is bounded and no longer writes rows.
- `CF-Connecting-IP` is trusted only from a Cloudflare peer, not from any trusted proxy.
- An upload's stored type is derived from file content, and uploads are never served as documents.

### Fixed
- The release tarball keeps `.env.example`, and CI asserts it is there.

## 1.9.15

### Fixed
- **Webpage widgets carry an honest note:** sites that refuse embedding do not work on a device, and
  no client-side signal can reliably tell "blocked" from "loading" (#230).
- The "Reload now" update toast is actually clickable (#229).

### Changed
- Session token resolution centralised across the manual verify sites; the unused `optionalAuth`
  middleware dropped.

## 1.9.14

### Fixed
- **Trial expiry auto-downgrade actually fires** (#228).
- 11 of 13 npm advisories resolved (lockfile only) (#225).

### Added
- Stripe checkout accepts promotion codes (#227).

## 1.9.13

**Content library.** A batch of workflow features for libraries bigger than a handful of files.

### Added
- Multi-file upload (#222), multi-select with batch delete and batch move (#224).
- Server-side search, type filter and sort (#221).
- Subtitle / caption support as a content property (#223).
- **Unstable-connection mode** — caps YouTube at 720p for weak Wi-Fi (#220).
- The Add Display modal shows the server URL, and `/download/apk` links GitHub Releases (#210).

### Fixed
- YouTube ENDED safety net for Shorts and flaky Android TV (#219).
- Visible D-pad focus stroke on the Android setup buttons (#218).
- Uploads respect the current folder (#211).

## 1.9.12

### Added
- **TOTP two-factor authentication** and **email verification on signup**.
- **Proof-of-play on Android and Tizen,** closing the Tizen parity gaps.
- Tizen SSSP install.
- Designer-made widgets can be edited in the designer again, including reconstruction of legacy ones
  (#207).

### Fixed
- Web player cold-start crash from a hoisting error in `renderSeq`.
- The advance timer is reconciled on group/wall mode transitions (#200, #208).
- Weather elements can switch to metric (#206).

## 1.9.11

### Added
- **Transition engine** — GL wipes across the web, Tizen and Android players, including image↔video
  transitions (#204).

### Fixed
- Android supersede wedge and leak, plus a stale-video guard on web and Tizen (#205).

## 1.9.10

**Directory board and widget stability.**

### Added
- Directory board: panel-ring scroll, in-place refresh, per-device frame diagnostic (#203), and
  JSON/CSV import with logo-replaces-title (#195).

### Fixed
- **A zero-duration widget no longer self-loops.** It pegged the Android main thread (#198), and the
  server now floors `duration_sec` so no player can be handed the condition (#199).
- Buffered widget swap and schedule-aware solo-board hold, killing the directory-board black flicker
  (#202); decode-gated image double-buffer does the same for Tizen stills (#193, #187).
- Directory board scroll stutter from a seamless-loop gap mismatch (#197).
- The cross-origin header is set on the route that actually serves content (#196).
- Modals scroll instead of overflowing the viewport (#194).

## 1.9.9

### Fixed
- **Pairing:** closed a deferred-offline reclaim race and made same-code adopt idempotent (#192).

## 1.9.8

### Added
- **Directory-search widget** — interactive search of a directory board, live-synced (#188).
- Dashboard version loading indicator with an immediate first poll (#181).

### Fixed
- YouTube Shorts render 9:16 instead of in a landscape frame (#184, #189).
- A stuck download back-off resets on content change and network reconnect (#170, #190).
- The soft keyboard appears for PIN/URL dialogs over immersive fullscreen (#191).
- Thumbnail images use `data-auth-src` in modals and views (#182), with hydration lazy by default
  (#185).
- Raspberry Pi setup handles both `chromium-browser` and `chromium` package names (#183).

## 1.9.7

### Added
- **SMTP transport** as an alternative to Microsoft Graph for email (#173, #179).

### Fixed
- **A reinstalled panel reclaims its device row** instead of being blocked (#180).

## 1.9.6

### Added
- **Device incident log** — offline cause, network-vs-reboot, display-sleep (#175).
- IndexNow and landing-page optimization (#177); integrations internal linking (#178).

### Fixed
- **Tizen portrait and flipped video via AVPlay hardware-plane rotation** — CSS rotation cannot touch
  the hardware video plane and produced a black screen (#170, #174).
- `/integrations/` is served explicitly so the nav link is not the login page.
- CI uses OS-assigned ephemeral ports for subprocess suites, ending a port-collision flake (#176).

## 1.9.5

**Group sync, device-owner foundation, and agency folders.** The largest release in the 1.9.x line.

### Added
- **Per-group synchronized playback** — every member of a group derives the same (index, position)
  from a server-disciplined clock and a deterministic schedule, so displays start and end each item
  together. Offline-native (no server needed at play time) and split-brain-proof (no leader role).
  Includes snap-on-load, a warm next-clip double buffer, and in-place duration edits (#167).
- **Device-owner tier foundation** — QR provisioning, content expiry, and the tier substrate the
  Tier-2 controls build on (#168).
- **Tier 0/1 system controls with no device-owner dependency** — volume, brightness and screen
  timeout on ordinary panels (#160, #169).
- **Per-token upload folder for agency tokens** — auto-created and subtree-confined (#158, #171).
- **OTA self-update kill switch** — global, per-device, and MDM auto-detect (#166).
- Dashboard version indicator with a GHCR update check (#165).

### Fixed
- **Rotation-aware media** — a portrait photo is upright on both the dashboard and the player
  (#170, #172).
- `bump-version.sh` handles the env-overridable Android version (#168).

## 1.9.4

### Added
- **Hidden settings menu on Android,** opened by a multi-tap BACK/ESC sequence and gated by a PIN;
  the PIN is server-provisioned per device and surfaced on the dashboard, replacing a hardcoded
  `0000` (#152).

### Fixed
- **A player sends its device id and token on reconnect before pairing** (#164).
- Android provisioning and playback robustness.
- Playlist `GET /:id` returns item schedules, so the editor shows them (#156).
- Draft preview runs in a server-side session to bypass CSP (#151).
- Tizen player wedge on a shared `#stage` (same class as #162).

## 1.9.3

**Liveness contract v4 and per-device settings that survive a re-pair.** Follows 1.9.2-patch3.

### Added
- **Exit-signal contract v1** — a player tells the server it is going away, across the server, the
  APK, the `.wgt` and the browser player, so "offline" can distinguish a clean exit from a
  disappearance. Surfaced in the dashboard as an offline annotation with a tooltip, a filter drill-in
  and a list label.
- **Liveness contract v4** — uniform heartbeat acknowledgement, ack-gap tracking, a throttle-aware
  client watchdog, browser lifecycle triggers, and an identity block, implemented across the server,
  the APK, the `.wgt` and the browser player. Includes a three-state dashboard liveness badge.
- **Per-device settings survive delete + re-pair,** keyed to the hardware fingerprint: a re-paired
  panel comes back with its name, orientation, timezone, notes and playlist already set (#150).

### Fixed
- **Legacy `-patchN` builds are treated as released versions,** so the existing fleet is offered
  updates.
- Tizen: watchdog config-proofing, teardown hygiene, dead-screen self-heal, offline snapshot,
  keep-awake re-assert and a suspend/resume handler.
- Dashboard: `device-detail.js` parse and runtime errors that took out the whole view; liveness badge
  filter regression; list-view legibility.
- CSP allows the Cloudflare Web Analytics beacon to load *and* report.

## 1.9.2-patch2

**Server/CMS-only field-safe net for #148 — NO Android APK, players unchanged.** Makes the
server absorb a device that opens duplicate/rapid sockets, so a thrashing PAIRED device
converges to ONE stable connection and stays online. It does **NOT** fix the client opening
duplicate sockets (the APK duplicate-socket root cause — separate track); **#148 is not closed
on this alone.**

### Fixed / hardened — eviction storm (#148)
- **Per-device session-settle debounce.** When a device_id with a LIVE incumbent socket opens
  another socket within a short window (`SESSION_SETTLE_WINDOW_MS`, default 2500ms), the
  duplicate is **soft-refused and the incumbent kept** — so a duplicate burst converges on one
  connection and the device stays online, instead of churning through evictions. This closes
  the gap the reconnect-throttle's **30s post-restart warm-up** leaves open (during warm-up only
  the hard ceiling applies, so a burst passed undamped and each new socket evicted the prior).
  The debounce is **warm-up-independent**.
- **Liveness safeguard:** the incumbent is only kept if its socket is genuinely live; a
  dead/half-open incumbent is replaced — the device is **never stranded offline**.
- **Soft refusal, never a quarantine** (paired-safe); single-session enforcement intact for a
  legitimate move; unpaired/abusive flapping still caught by the existing limiters.

Operational note: a chunk of the observed churn was the warm-up window **re-opening on every
rapid patch redeploy** — the debounce closes that in code, but reducing redeploy frequency
independently reduces warm-up-window exposure.

Server/CMS only; ships no APK (versionCode still increments so a future player build is
OTA-recognized). Docker: `ghcr.io/screentinker/screentinker:1.9.2-patch2` (pre-release —
`:latest` stays at 1.9.2).

## 1.9.2-patch1

**Server/CMS-only connection-lifecycle hardening for #148 — NO Android APK, players stay on
their current builds.** This strictly HELPS and de-risks, but is **NOT a guaranteed #148 fix**:
the MAXHUB client-side reconnect failure and the disconnect synchronizer (edge conntrack /
reporting) are separate, unproven-here tracks that may still require a client update / a Bold
Sophos-edge review — **do not consider #148 fully closed on this patch alone.**

### Fixed / hardened — connection lifecycle (#148)
- **The flap-limiter no longer quarantines legitimate PAIRED devices on reconnect churn.** A
  paired + authenticated device reconnecting is exempt from the 30-min quarantine escalation
  (a brief soft cooldown at most), so a repeated edge/NAT flush behind one SNAT IP can no
  longer be amplified into a self-inflicted fleet-wide lockout. Unpaired/abusive flapping is
  still quarantined (the attacker / unprovisioned-hammering case is unchanged).
- **Marking a device offline now also closes its socket**, so DB-offline can't diverge from
  socket-state into a silent half-open the client is never told about.
- **Faster half-open detection:** ping interval 30s → 15s (the pong TIMEOUT is kept at 30s so
  decode-loaded TV WebKits aren't falsely dropped) → dead-peer detection 60s → 45s on BOTH the
  server AND the client (the client inherits these via the handshake — **no APK needed**).
- **TCP SO_KEEPALIVE** on every connection so a half-open TCP can't persist indefinitely at the
  OS layer.

Server/CMS version only; ships no APK (versionCode still increments so a future player build is
OTA-recognized). Docker: `ghcr.io/screentinker/screentinker:1.9.2-patch1` (pre-release —
`:latest` stays at 1.9.2).

## 1.9.2

**⚠ Major internal hardening release (the "#146" rewrite) — large blast radius.** 1.9.2
rewrites the connection / maintenance / OTA hot paths to kill an event-loop death spiral,
plus adds usage-metering (billing) and web-player fixes. If you bisect a regression to the
1.9.x line, 1.9.2 is the big one. Core invariant introduced: **no synchronous op may block
the event loop for more than ~50ms**, ever. Every new subsystem has an env kill-switch.

### Fixed — maintenance / prune (the death-spiral root cause)
- **Non-blocking, chunked, per-device `device_status_log` prune.** The old whole-table
  `ROW_NUMBER` sort froze boot for 40–48s at ~1M rows → healthcheck fail → restart loop that
  wiped in-memory throttle state → the spiral. Prune is now per-device, indexed, batched with
  `setImmediate` yields (`lib/chunked-prune.js`), async, re-entrant, and band-gated on the
  interval run (the startup prune is intentionally un-gated so a bloated table self-heals on
  first boot without freezing it). All table-growth sweeps (status-log, play-logs,
  provisioning, telemetry, lag) route through the chunked helper. New index
  `idx_devices_provisioning`. **Measured worst-case event-loop gap under the storm harness:
  <300ms across 300k rows (was 40–48s).**

### Fixed — reconnect / flap
- **Per-device flap-rate limiter** (`lib/flap-limiter.js`): a device reconnecting faster than
  `CONNECT_RATE_MAX` (20) per `CONNECT_RATE_WINDOW_MS` (5min) is refused at the register gate,
  keyed via a **SNAT-safe identity chain** (device_id → fingerprint → token → one bounded
  global anon bucket) — **never by IP** (the whole fleet egresses one IP). After repeated
  trips a hard flapper is **quarantined IN-MEMORY for 30min and auto-clears** — it is NOT a
  durable DB block.
- **Operator block kill-switch:** `POST /api/devices/:id/{block,unblock}` + a dashboard
  button; the block check resolves the effective device_id via the identity chain so a
  device_id-less reconnect of a blocked device is still caught. Takes effect on next register,
  no restart.
- Also folded in: false-offline fixes (live-socket liveness beats a lagged heartbeat clock;
  evicted-socket re-arm race) and per-connection fail-fast so one device's handler throw can
  never exit the process.

### Fixed — OTA (SNAT-safe)
- `/api/update/check` early-returns before any filesystem call when there's no offer; APK
  metadata is cached. `/download/apk` gains a **band-aware** global concurrency + rate guard
  that sheds with **503 Retry-After only under elevated/critical loop-lag** — under normal
  band, downloads serve freely (a coordinated fleet rollout is never staggered when healthy).
  All limiting is global/aggregate — **no per-IP limiting** (SNAT).

### Added — telemetry / logging / observability
- Batched `event_loop_lag` inserts (buffered, flushed every 10s) and coalesced high-frequency
  logging (one summarized line per key per 30s; band *changes* stay immediate).
- **Throughput counters** (running total + last-completed-window) in the `/api/status` debug
  block so a flapper/flood shows on the server itself (`flap.refusedLastWindow` climbing while
  `band=normal` = the limiter absorbing it cheaply). The debug block is now **admin-toggleable**
  (Admin tab, persisted, no restart; default follows `STATUS_DEBUG_ENABLED`).
- **`devices_connected`** on `/api/status` (always-on): the live WS-socket count from the
  heartbeat connection map (NOT the lagging `devices.status='online'` column).

### Added — billing (usage metering)
- **Billable Screens** metering per the ByteTinker–Bold agreement — the contractual
  system-of-record. A durable daily rollup (`device_usage_daily`) is accumulated incrementally
  off the heartbeat tick from live presence (retention-independent), pruned chunked. Exposed on
  a **dedicated, admin-gated `GET /api/billing/usage`** route (NOT on `/api/status`; billing is
  revenue data). Readable via an **owner-minted, revocable `billing:read` scoped token**
  (`scripts/mint-billing-token.js`) that authorizes billing-read and nothing else, OR a
  platform-admin session. See [`docs/billing.md`](docs/billing.md).

### Fixed — web player
- **"Unchanged" refresh no longer drops the video.** On a reconnect the server re-emits
  `device:paired` while content is already playing; the player showed the idle "Waiting for
  content…" overlay unconditionally (covering live video; audio kept playing underneath) and
  the following "Playlist unchanged" left it up. Idle now shows only when genuinely idle, and
  an unchanged refresh is a strict no-op that leaves playback exactly as-is.
- Hardened `PlayerMediaHealth` call sites to guard by **method** (not object) so a stale-cached
  player module can't throw `shouldShowIdle is not a function` and abort a socket handler.

### Added — translations
- Italian (`it`) locale updated (#145).


## 1.9.2-beta1 — unreleased

### Fixed — server resilience (#142)
- **A single flapping device can no longer saturate the event loop.** A new
  load-aware, per-device reconnect throttle (`lib/reconnect-throttle.js`) gates
  genuine reconnects *before* the heavy register work (DB writes + playlist build).
  The verdict is per-device; global event-loop lag only multiplies an
  already-flagged device's backoff and never throttles a healthy one. Hard ceiling
  + cold-start warm-up so a full-fleet reconnect after a deploy is never throttled.
- **`device_status_log` growth is bounded.** Added
  `idx_device_status_log_device_ts`, a global retention sweep (`pruneStatusLog`,
  `STATUS_LOG_RETENTION_DAYS` default 3) covering removed/idle devices and the
  `offline_timeout` path, and de-duplicated the table's `CREATE TABLE`.
- **`content-ack` spam de-duplicated.** Repeated identical
  `(device_id, content_id, status)` reports are suppressed within
  `CONTENT_ACK_DEDUP_MS` (default 10s).
- **Provisioning cleanup window corrected.** Unclaimed provisioning devices are now
  swept after 24h (the code used `365 * 86400` — a year — contradicting its own
  comment).

### Added — observability (#142)
- **Event-loop lag telemetry** via `perf_hooks.monitorEventLoopDelay()`. Sampled to
  a bounded `event_loop_lag` table (indexed + pruned, `LAG_TELEMETRY_RETENTION_DAYS`)
  and surfaced on `/api/status` as `loop_lag` (mean/p50/p99/max + band).

### Maintenance
- Operators whose `device_status_log` is already bloated from a pre-1.9.2 deployment
  should reclaim disk with a **one-time manual `VACUUM`** in a maintenance window;
  retention now bounds further growth. Auto-VACUUM is intentionally not enabled.
  See [`docs/maintenance-device-status-log.md`](docs/maintenance-device-status-log.md).

## 1.9.1-beta3 — unreleased

### Fixed — Tizen player
- **#118 Sticky "Not authenticated" banner.** On TV sleep/wake the socket reconnects and
  a heartbeat could fire on the fresh, not-yet-registered socket; the server rejected it
  with `device:auth-error`, which the player showed as a *sticky* toast over still-playing
  content (and, worse, dropped its saved credentials and re-paired). Heartbeats are now
  gated on a per-connection `authenticated` flag (set only between `device:registered` and
  `disconnect`/`auth-error`), the heartbeat timer is stopped on `connect`/`disconnect`/
  `auth-error`, the stale banner is cleared on `device:registered`, and the `auth-error`
  toast is non-sticky so any transient case self-clears.
- **#119 `app_version` stuck at `1.0.0`.** The hardcoded constant made every Tizen device
  report `1.0.0` regardless of the installed `.wgt`. The version now resolves at runtime
  from `config.xml` via the Tizen application API, with a fallback constant that
  `build-wgt.sh` stamps from `config.xml`'s `version=""`.

### Added — Tizen player
- **Video walls (`wall:sync`).** The Tizen player now supports wall membership: when the
  payload carries `wall_config`, a new `WallController` positions the stage (vw/vh) as this
  screen's slice of the wall and drives the single-zone player as leader or follower. The
  leader broadcasts `wall:sync` at 4Hz; followers align their index and keep their video
  locked to the leader's clock with a latency-compensated drift controller (hard-seek past
  0.3s, gentle ±3% playbackRate nudge past 0.05s), and request an immediate position on
  (re)connect via `wall:sync-request`. Mirrors the web player (the Android player has no
  wall support). Per-tile `rotation` is not applied yet (web-player parity). Wall emits are
  gated on auth + connection so a pre-register tick can't trip `device:auth-error`.
- **Multi-zone layouts (Android parity).** The Tizen player now renders assigned layouts,
  not just fullscreen single-zone. A new `ZoneRenderer` (ports the Android `ZoneManager`)
  positions zones by percent geometry with `z_index`/`fit_mode`/background, groups
  assignments by `zone_id` (unassigned content goes to the first zone), and rotates each
  zone independently with the same per-item schedule gating (#74/#75). `app.js` selects the
  renderer from `payload.layout`; single-zone playback is unchanged. (Video walls
  `wall:sync` are still Android-only.)
- **#121 Remote commands.** Added a `device:command` handler (`refresh`, `launch`,
  `screen_on`, `screen_off`, plus honest no-op toasts for `update`/`reboot`/`shutdown`,
  which need B2B/MDM privileges a sideloaded app lacks). Removed the dead `device:reload`
  listener (the server never emitted it) in favour of `device:command` `refresh`.
- **#120 Dashboard preview.** Added `device:screenshot-request` / `device:remote-start` /
  `device:remote-stop`. Images capture for real; `<video>`/YouTube fall back to a status
  card because the TV's hardware video plane and cross-origin iframes can't be read into a
  `<canvas>`. See `tizen/README.md` for the support matrix.
- **#122 Updates / boot.** Documented the supported paths — `.wgt` re-sideload or URL
  Launcher/MDM refresh for updates, and display-level kiosk/URL-Launcher settings for
  auto-launch on boot (there is no in-app OTA or `config.xml` autostart for a sideloaded
  consumer TV web app).

## 1.9.0 — 2026-06-11

### Added
- **Per-playlist-item schedules.** Each playlist item can carry one or more schedule
  blocks — active days, a start/end time-of-day, and optional start/end dates. An item
  plays when the screen's local "now" matches at least one block; an item with no
  blocks always plays. Edit per item via the clock icon in the playlist editor (a badge
  summarises the schedule on each row).
  - **#74 dayparting:** time-of-day + day-of-week windows, including overnight windows
    that cross midnight (a Fri 22:00–02:00 block is active Sat 01:00).
  - **#75 auto-expire:** inclusive start/end dates; an item past its end date stops
    showing automatically — even on offline screens, because evaluation is on-device.
- All three players (web, Android, Tizen) evaluate schedules client-side against their
  own clock, so dayparting and expiry work offline. They share one evaluator contract,
  `shared/schedule-vectors.json` — 39 conformance vectors covering DST (US + AU),
  overnight-wrap day anchoring, timezone correctness, and date boundaries. CI runs the
  vectors against the JS evaluator (node) and the Kotlin port (Gradle/JUnit); the Tizen
  copy is byte-identical to the JS source and checked under node.
- Device detail now shows the screen's reported timezone and clock, with a **clock-skew
  warning** when the device clock differs from the server by more than 2 minutes (a bad
  device clock makes schedules fire at the wrong local time).

### Changed — device-level schedule timezone (behaviour change)
- Device/group **schedule overrides** (the existing calendar feature) are now evaluated
  in each device's effective timezone instead of the server's local time. Previously the
  `schedules.timezone` field was never applied and "07:00" meant the *server's* 07:00.
  Now "07:00" means the *screen's* 07:00 — which is what was intended.
  - **Who is affected:** self-hosters whose server timezone differs from their screens'
    timezone — their existing device schedules will shift to fire at the screens' local
    time. Single-timezone deployments (server and screens in the same zone) are
    unaffected. A device with no timezone set and not reporting one falls back to the
    server clock (unchanged from before).

### Fixed
- **#81 — release APK is now v1 + v2 + v3 signed.** With `minSdk 26`, the Android Gradle
  Plugin defaulted the v1 (JAR) signature *off*, producing a v2-only APK that some
  MDM-managed commercial signage (e.g. MAXHUB via the Pivot MDM) silently removes on the
  next reboot — so screens that power-cycle nightly lost the app and fell back to the
  setup screen. Setting `enableV1Signing = true` had no effect at minSdk ≥ 24; the release
  build now re-signs with `apksigner` and a low `--min-sdk-version` to emit the JAR
  signature alongside v2/v3. Verified to install and run on Android 14+/API 36 as well.

### Notes
- **Scheduling fails open.** If the on-device evaluator ever errors (bad timezone id,
  malformed block), the item **plays** rather than being hidden. A blank screen is worse
  than an over-running promo — this is a guarantee, enforced in all three players.
- Windows are enforced at **item boundaries**: a long item finishes before the schedule
  is re-checked, so it can overshoot its window by up to its own duration.
- **A single video *with a schedule* now re-renders at each loop boundary** so its window
  can be re-evaluated; seamless native looping still applies to unscheduled single videos.
  Deliberate tradeoff — a brief seam each loop for a scheduled lone video, in exchange for
  its daypart/expiry actually being honoured.
- **Re-publish required:** editing a schedule puts the playlist into draft; publish to
  push schedules to devices. Existing published playlists keep playing unchanged until
  re-published.
- Players that predate this release ignore the new fields and keep playing everything
  (graceful degradation) — update players to honour schedules.
