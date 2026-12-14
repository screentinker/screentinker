# TV-safe video copies (3.0)

## The problem

Samsung Tizen signage TVs decode video on a hardware decoder sized for 1920x1080. A portrait-shaped
("tall") clip encoded as 1080x1920 is taller than that decoder will open:

- on a TV mounted **landscape**, the HTML5 `<video>` stays black;
- on a TV mounted **portrait**, AVPlay (which the player uses to turn the hardware video plane)
  fails to prepare the stream, and the player showed "Portrait video isn't supported on this TV".

Wide videos are not affected: on a portrait screen they keep playing through AVPlay with hardware
rotation, as before. Portrait **images** are not affected either: they are cropped on a landscape
screen only because the default fit is *Crop* (cover). Set the playlist item's fit to **Fit** to
show the whole picture with bars.

## What ScreenTinker does

The server makes a copy of a tall video that the TV can decode, and the TV plays the copy that
matches how it is mounted:

| Screen orientation | Copy | What it is |
|---|---|---|
| Portrait | `rot_cw` | the video turned 90° clockwise into a landscape frame (at most 1920x1080). The TV plays it full-screen with **no** rotation: the file already is the picture the panel shows. |
| Portrait (flipped) | `rot_ccw` | the same, turned 90° counter-clockwise. |
| Landscape / on a video wall | `fit` | the video, upright, scaled to fit inside 1920x1080. The playlist item's fit setting (Fit / Fill / Crop) still applies. |

Copies are H.264 (yuv420p) + AAC, `+faststart`, with no rotation metadata.

While a copy is being made, a Tizen TV says so on screen ("preparing a TV-friendly copy — it will play
automatically once ready") and switches to the copy by itself when it is ready. If the server cannot
make one (no ffmpeg, switched off, failed, monthly allowance used up) the TV says that instead.

## Slide videos on the native desktop player (WebM copies)

The native player shows slides in its built-in Chromium (QtWebEngine). On **Windows** that engine
comes from the PySide6 packages, which Qt builds **without H.264**: a video inside a slide (a video
element or a background video) in the usual MP4/H.264 format never plays there, and nothing on the
screen or in the log says why. Videos played as their own playlist item are not affected (they play
through Qt's media player, which decodes H.264). The Linux and Raspberry Pi package uses Debian's
build of the same engine, which has H.264, so it is not affected either. The macOS build uses the
same PySide6 packages as Windows, so it most likely behaves like Windows (not measured); the probe
below decides on each screen, so neither case needs a setting.

So the native player asks its own engine at start whether it plays H.264. When it does not but plays
VP9, it declares the `playback.slide_video_webm` capability, and for that screen only:

- every uploaded video in its slides that is not already WebM gets a **WebM copy** (VP9 + Opus, any
  shape, longest side at most 1920, never enlarged), made by the same queue as the TV copies, with
  the same CPU gates, time window and monthly allowance;
- once the copy is ready, the slide names the copy for that screen, and the player downloads and
  keeps it for offline playback like the slide's other media. Until then the slide stays as it was.

Other screens keep the original file and cost no extra encoding. WebM is encoded in software
(`libvpx-vp9` at real-time speed); the hardware encoders above are H.264 only. Uploading slide videos
as WebM avoids the copy altogether. The content details show the copy's state as **WebM copy for
slides**.

A corporate-mandated or feed slide shown in another workspace's screens gets its copy the same way.
The copy belongs to the slide's workspace and is made once for every screen that shows it.

On hosted servers the WebM copies share the **monthly allowance** with the Samsung TV copies, and
they are made for videos of every shape, not only portrait ones. One Windows screen showing many
slide videos can therefore use up the allowance before a portrait copy for a Samsung TV is made.
Uploading slide videos as WebM, or raising `VIDEO_VARIANTS_ORG_MONTHLY_MINUTES`, avoids that.

## AV1, VP9 and HEVC videos on screens without that decoder (H.264 copies)

Some players have no decoder for a newer video format. An Android TV box built on the Amlogic
S905L3 (Android 9), for example, has no AV1 decoder, and YouTube serves 1080p as AV1, so a video
downloaded from YouTube plays as nothing at all on it. For such a screen the server makes an
**H.264 copy** (kind `h264`): the video re-encoded to H.264 + AAC, upright, scaled to fit inside
1920x1080 only when it is larger, with the same encoder settings, hardware encoders, CPU gates, time
window and monthly allowance as the TV copies above.

A copy is only made for a video whose own codec is **AV1, VP9 or HEVC (H.265)**, and only for a
screen that needs it. A screen needs it when either:

- its **Play AV1/VP9/HEVC videos from an H.264 copy** setting is on (the display's Info tab,
  settings; any workspace editor can change it, and the change is in the activity log). With the
  setting on, the screen is treated as missing all three decoders; or
- its player declares the `playback.missing_video_codecs` capability and reports which of `av1`,
  `vp9` and `hevc` it lacks. The Android player probes its decoders (`MediaCodecList`) at start and
  does this on its own once updated; the web player (a browser, Chromebook or Raspberry Pi kiosk)
  asks the browser (`canPlayType` and `MediaSource.isTypeSupported`) at every connect. Chrome on
  Linux without a hardware HEVC decoder reports `hevc`, for example. The display's settings then
  show what it reported. A web player inside a BrightSign host or on a Samsung SSSP screen, where
  video plays outside the page, reports nothing.

For such a screen, a video in one of the codecs it lacks is sent as the copy once the copy is ready,
and as the original until then (the content details show **H.264 copy: Preparing…**, then
**Ready**). Nothing about the player changes: the payload simply names the copy's file and revision,
so a player that loads `/uploads/content/<file>` and one that loads `/api/content/:id/file?rev=…` both
receive the copy. Every other screen, and every other video, gets exactly what it got before.

The codec is read with `ffprobe` at upload. Videos uploaded before this version are read once, in
the background, the first time a screen that needs to know is sent them. Those reads run one at a
time, and only while copies may be made (the same on/off switch and time window), because reading a
video kept in cloud storage downloads it first. A read that fails for a reason that may pass (the
file could not be fetched, ffprobe timed out) is tried again about ten minutes later; only a file
ffprobe reads and finds no video stream in is marked as unknown.

### ProRes, DNxHD, CineForm and MPEG-2 (no screen plays them)

Some formats come straight from an edit suite or an AV system and no screen plays them as they are:
**ProRes**, **DNxHD**, **CineForm** and **MPEG-1/MPEG-2** (`.mpg` program streams are accepted for
this reason). A browser player played their sound over an empty screen. For these the H.264 copy is
made for **every** screen, whatever its player reports, and it is queued at upload. The library marks
such a video **Converted for screens**, with the reason, and its details show the copy's state. If
video copies are turned off on the server (Platform, System) the details say so and suggest exporting
the video as an H.264 MP4. Older uploads whose codec was never read are not probed for this.

### When a screen still cannot show a picture

A web player that plays a clip whose picture it cannot decode (the sound plays, the picture size
stays 0) treats it as a broken clip: it pauses it, writes `[media] video has no picture` to its log,
skips to the next item (a clip alone in its playlist stays paused) and reports a **Playback error**
on the screen's page, under **Recent incidents**, naming the file (at most once per clip every 10
minutes). The next loop skips the clip at once. Once the server sends an H.264 copy the clip plays.

This covers trigger playlists and the attract loop of an interactive kiosk item as well as the
screen's own playlist. A screen on a site cache fetches the H.264 copy from this server, not from
the LAN box: the box holds the original, which is the file the screen cannot play.

## "Already rotated for portrait screens"

If you prefer to rotate the video yourself (for example, export it from your editor as a landscape
1920x1080 file with the picture turned sideways), open the video in the **Content library**, edit its
details and tick **Already rotated for portrait screens**. The same switch is on the video's row in
the playlist editor ("Pre-rotated"); it is the file's own setting, so it applies in every playlist.

Portrait screens then play that file exactly as it is, without rotating it again:

- **Samsung Tizen**: plays the file full-screen, unrotated (no AVPlay rotation).
- **Web player** (browser, Raspberry Pi / Windows / macOS kiosks that run it): the video is turned
  back inside the rotated page, so the net turn is zero.
- **Android**: the video view is turned back inside the rotated stage.
- **BrightSign** rotates its whole output in hardware rather than in the page, so the switch has no
  effect there yet. Other native players (Roku, webOS, tvOS, Vega) do not read the switch yet.

Landscape screens play such a file normally. A file marked this way never gets a server copy.

## CPU: copies are only made when they are needed

Re-encoding video is the expensive part, so the server is careful about it:

- **Only when a screen needs it.** A copy is only made for a tall uploaded video, in a workspace that
  has at least one screen whose player declares the `playback.video_variants` capability (the Tizen
  player today), and only the kind that screen's orientation needs (`rot_cw` only if there is a
  portrait screen, `fit` only if there is a landscape one). Copies are queued at upload when such a
  screen already exists, or later, when such a screen is sent a video whose copy is missing.
- **One at a time, at low priority.** By default one encode runs at a time, under `nice -n 19`, with
  `-threads 2` and the x264 `veryfast` preset.
- **Paused while the server is busy.** A job waits while the host CPU was above the threshold (70%
  by default) over the last minute, and starts once it calms down. This applies to video copies only.
  Image-as-video conversions (large stills turned into a looping clip for Android's native video
  plane) do not wait for it: each takes a few seconds of one core at the lowest priority, one image
  at a time, and a minute's measurement before each would take far longer than the work. They do
  follow the on/off switch, the time window and the monthly allowance.
- **Optional time window**, e.g. `22-6` to only encode overnight (server local time).
- **Monthly allowance per organization** (hosted): minutes of source video encoded per month. When it
  is used up the copy is refused politely (the TV and the content details say so) and is tried again
  next month, or when someone presses *Try again*.
- **Hardware encoding** is used when the server has a working `h264_nvenc`, `h264_qsv` or
  `h264_vaapi` encoder (checked with a one-frame test encode at first use); otherwise libx264.

## Where to see it

- **Content library → edit a tall video**: "TV-friendly copy: Preparing… / Ready / Couldn't be made",
  with *Try again* after a failure.
- **Content library → an image shown as video on Android**: "Image as video: Generated / Preparing /
  Unavailable". A failed conversion shows why, with *Try again*. Failed conversions are not retried on
  their own (one that ran the server out of memory would otherwise run at every start); once the cause
  is fixed, **Platform → System → Image as video** shows how many failed and *Retry all*
  queues them again.
- **Platform → Overview**: a "TV copies" card next to the CPU card shows the queue length, the job
  running now, why the queue is waiting (server busy, outside the time window, ffmpeg missing) and
  the encoder in use.
- **Platform → System → TV-friendly video copies**: on/off, time window, copies at the same time,
  CPU threshold and the monthly allowance.

## Settings and environment variables

Each Platform setting has an environment default; a value saved in Platform → System wins.

| Variable | Default | Meaning |
|---|---|---|
| `VIDEO_VARIANTS_ENABLED` | `true` | Make copies at all. |
| `VIDEO_VARIANTS_WINDOW` | empty (any time) | Hours to encode in, e.g. `22-6`. |
| `VIDEO_VARIANTS_CONCURRENCY` | `1` | Encodes at the same time (1–4). |
| `VIDEO_VARIANTS_MAX_CPU` | `70` | Pause while host CPU over the last minute is above this %. Video copies only; image-as-video conversions do not wait for it. |
| `VIDEO_VARIANTS_ORG_MONTHLY_MINUTES` | `600` hosted, `0` self-hosted | Per-organization monthly allowance in minutes of encoded source duration: video duration plus 1 second per generated image-as-video variant (0 = no limit). |
| `VIDEO_VARIANTS_HWACCEL` | `auto` | `off` for libx264 only, or `nvenc` / `qsv` / `vaapi` to try just that one. |

Self-hosting: the copies need `ffmpeg` and `ffprobe` on the server's `PATH` (the Docker images
already include them). Without them, tall videos keep the old behaviour and the TV says that ffmpeg
is missing.

## Storage, export and deletion

Copies are stored next to the original (`stv_<content>_<kind>_<random>.mp4` in the content folder,
`.webm` for the WebM copy of a slide video),
served by `GET /api/content/:id/variant/:kind` with the same access rule as the original file.
Like thumbnails, they do not count towards the storage allowance. They are a cache: they are not part
of an organization export (the new server makes its own when its screens need them), and they are
removed when the video is deleted or replaced (a replaced file gets new copies). A periodic sweep
removes any copy whose video is gone.

Going back to an older version after this one has run is harmless: the older version counts any WebM
copies in a video's Samsung status line, and it never makes or plays them. Deleting a video in the
library still removes its WebM copy. Only a copy whose video left another way (a workspace or account
deletion, a retention sweep) stays on disk, because the older sweep only looks for `.mp4` copies; such
files can be deleted by hand (`stv_*_webm_*.webm` in the content folder), or are removed by this
version's sweep once it runs again.

## For developers

- Server: `server/lib/video-variants.js` (queue, gates, ffmpeg), `content_video_variants` and
  `video_variant_usage` tables, payload fields stamped in `server/ws/deviceSocket.js`.
- Payload, per video item: `width` / `height` (display size), `video_prerotated: 1` when marked,
  `video_variants: { kind: rev }` for ready copies, and for a screen that uses copies but whose copy
  is missing, `video_variant_state` (`preparing` | `unavailable`) and `video_variant_reason`
  (`no_ffmpeg` | `disabled` | `failed` | `allowance`).
- Tizen: `tizen/js/video-plan.js` decides the file and the path; `player.js renderVideoFlat` plays a
  turned copy in the unrotated `#flatVideo` layer.
- A player opts in by declaring `playback.video_variants` and building
  `/api/content/:id/variant/:kind?rev=…` from `video_variants`.
- H.264 copies (kind `h264`): `devices.h264_copies` (the setting) and `devices.missing_video_codecs`
  (a JSON list from `av1`/`vp9`/`hevc`, sent by the player as `missing_video_codecs` beside its
  `capabilities` in the register message; anything else in the list is dropped, and an absent or
  malformed value leaves the stored one alone). `content.video_codec` is ffprobe's codec name and
  `content.video_codec_file` the file it was read from: a codec only counts while the row names that
  file. `stampH264` (lib/video-variants.js) rewrites the item's `filepath`, `content_rev` (the copy's
  revision), `file_size` and `mime_type` (`video/mp4`) and drops `file_url`; `GET
  /api/content/:id/file?rev=<copy revision>` serves the copy under the original's gate, and
  `/api/content/:id/variant/h264` serves it too. A tall video on a screen that plays the TV-safe
  copies is left to those (they are H.264 already). `stampH264` also runs on trigger items and on
  each kiosk attract list. An item swapped to its copy (`filepath` matching `stv_<id>_h264_<hex>.mp4`,
  `isH264CopyFile`) is left out of `site_cache.files` and of the site cache manifest
  (`lib/site-cache/origin.js contentIdsInPayload`), since the digest there is the original's.
  Older rows' codecs are read by `learnCodec` through a one-at-a-time queue gated by `enabled` and
  the window; a transient failure leaves `video_codec` NULL and is retried after 10 minutes.
- WebM copies of slide videos (kind `webm`): a player declares `playback.slide_video_webm` (the
  native player does after `native/screentinker_native/ui/codec_probe.py` found no H.264 in its
  QtWebEngine). `stampSlideMedia` (lib/video-variants.js) queues the copy and, once it is ready,
  rewrites that screen's `widget_media` entry to `{ content_id, filepath: <copy>, content_rev: <copy
  rev>, mime_type: 'video/webm', variant: 'webm' }`, which also moves `widget_rev`; the slide render
  with `?device=` names the same file (`routes/widgets.js slideVideoAware`). The native player caches
  it as `<content_id>_webm` and fetches it from `/api/content/:id/variant/webm`.
