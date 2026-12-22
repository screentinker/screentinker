# Installing HolidayTinker

HolidayTinker needs ScreenTinker 3.4.0 or later, self-hosted (hosted screentinker.com keeps plugins
off). It adds no dependencies: it uses Node built-ins and two things the server already has
(`qrcode`, and core's `lib/image-ops` worker for photos).

## 1. Get the files in place

- **ScreenTinker 3.5.0 and later (git checkout or Docker):** nothing to copy. HolidayTinker is
  bundled: in `plugins/holidaytinker` of a git checkout, and in `/app/plugins/holidaytinker` of the
  Docker image (the Dockerfile copies `plugins/`). Go straight to step 2.
- **A different version than the bundled one, or a 3.4.x server:** copy the folder to
  `$DATA_DIR/plugins/holidaytinker` (on Docker, the `/data` volume). A data-dir copy with the same id
  **overrides** the bundled one, so it keeps running that version after a ScreenTinker upgrade until
  you remove or replace it. Optionally click **Pin** in Admin > Plugins to lock the tree to its
  current hash.
- **Not supported:** uploading it as a dashboard zip (Admin > Plugins upload). Core's zip allowlist
  accepts only `plugin.json`, `index.js`, `README.md`, `LICENSE` and `public/**`, at most 64 files;
  HolidayTinker has `lib/`, `packs/` and `docs/`. The release package is a zip to **extract** into the
  drop folder, not to upload.

## Upgrading from 0.9.0-experimental

Bundled: upgrade ScreenTinker. Drop-folder: replace the folder (or remove it to use the bundled
copy) and restart. Stored data upgrades itself on first load: memories imported from
TimeTinker or saved from messages by 0.9 are **held off the screens** until confirmed (their authors'
consent to reuse was never recorded); see TIMETINKER-INTEGRATION.md, "Memories from before 0.10".
TimeTinker archives must come from TimeTinker 1.1 or later. A HolidayTinker 0.10 backup restored into
0.9 would lose the new memory fields; take a backup before upgrading and keep it to roll back.

## 2. Enable

```
PLUGINS_ENABLED=true
```

Restart. In **Admin > Plugins**, enable **HolidayTinker**, then restart again. A **Plugins >
HolidayTinker** link appears in the sidebar for workspace members.

## 3. Let screens and phones reach it

Screens and guests' phones talk to `/api/plugin-kiosk/holidaytinker`, which core fences:

- If your server or workspace has a **LAN fence** covering "screens", that fence decides.
- Otherwise the plugin setting **"Networks screens and guests' phones may use"** decides; the default
  `private` admits private networks such as home Wi-Fi. Only private, link-local or loopback ranges
  may be named there. To admit a public address, put it in the workspace LAN fence.
- Behind a reverse proxy, list it in `VIEW_TRUSTED_PROXIES` so the real client address is used.

Guests on mobile data cannot join. That is deliberate: HolidayTinker does not weaken the fence.

## 4. Set up

Open **Plugins > HolidayTinker**. The wizard asks for a home or event name, time zone, the countdown
moment, a theme, whether guests may join, and the address phones use to reach this server (for the
QR code). Then add widgets: **Widgets > New widget > HolidayTinker: ...**, paste the display code
from **Display designer**, and put the widget in a playlist or layout.

## Removing it

Disable it in Admin > Plugins and restart. Widgets of its types then show a quiet blank until it is
back (core's behaviour). To remove its data first, use **Settings > Delete all HolidayTinker data**
in each workspace, or delete `$DATA_DIR/plugin-data/holidaytinker`.

## Environment variables (tests and tuning)

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOLIDAYTINKER_POLL_MS` | 20000 (4000 live) | How often screens poll the feed |
| `HOLIDAYTINKER_SWEEP_MS` | 45000 | Delay of the first orphan sweep after boot |
| `HOLIDAYTINKER_SERVER_DIR` | (auto) | Where to find the server's `qrcode` and `lib/` if not found automatically |
