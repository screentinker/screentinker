# Video poster frame (first frame of a slide video)

A video in a slide (a video element or a background video) used to show an empty box until the
player had decoded its first frame. On slow panels that is a second or more of black. The server now
takes the first frame of each video a slide shows, once, and the slide page names it as the video's
`poster`, so the frame shows at once and the video takes over when it plays.

There is nothing to switch on. It applies to every slide with a video, on every player that shows
slides.

## On the server

- `server/lib/video-poster.js` extracts frame 0 with ffmpeg at the video's own resolution, capped
  at 1920 pixels on the long side (square pixels, rotation applied, even width and height), as a
  JPEG. ffmpeg reads only the local file and only video container formats.
- Only videos that a slide shows get a poster: a video that is only in a playlist, or not used at
  all, costs no CPU, disk or download from a storage backend. The small queue (one ffmpeg at a
  time, `-threads 1`) takes a video when a slide with it reaches a screen, and after a video that a
  slide shows is replaced. At start and every 6 hours it fills in posters for videos that slides
  already showed before this feature, 500 at a time.
- A video on a storage backend (S3, Azure, MinIO) without a local copy is downloaded once into the
  storage cache to read its first frame.
- No ffmpeg on the server: no posters, and the queue retries every 10 minutes. Slides still play;
  they only show the empty box as before. A video ffmpeg cannot read is tried 3 times, then left.
- The state is the table `content_video_posters` (created at boot, no manual step). Each row is
  bound to the video file and its revision, so a replaced video gets a new poster.
- Files are `uploads/content/stp_<20 hex>_<12 hex>.jpg`, served as immutable static files.
  `GET /api/content/:id/poster?rev=` serves the same file to players, with the same access check
  as the video itself.
- A remote (URL) video has no poster. A background photo, when the slide has one, stays the
  poster of the background video.

- Scale-out: every node runs its own queue against its own database and `uploads/content`, so no
  two nodes ever claim the same row. A replica skips workspaces copied from its primary (the
  primary extracts those), like the other background sweeps; a screen attached to a replica plays
  such a slide without a poster.

### Cleanup

The poster goes with its video: deleting the content, replacing its file, removing an
organization or workspace, and the unreferenced-content cleanup all remove it. A database trigger
removes the row when the content row goes, and a sweep at start and every 6 hours deletes any
`stp_` file or row that no longer has a video (for example after a crash between the two).

### After the upgrade

As each poster becomes ready, the slides that show its video get a new revision, so every screen
reloads each slide with a video once. This happens in the background over the first minutes (one
extraction at a time) and needs nothing from the operator.

## On the players

| Player | What it does |
| --- | --- |
| Android | Downloads the poster once, scales it to cover its screen (never enlarged), keeps only that copy (`<id>.video-poster-<rev>-<long>x<short>.jpg` next to the video) and answers the slide from it, offline too. |
| Linux, Windows, Raspberry Pi (native) | Same as Android: scaled once in a worker thread with Qt, served through the `st-slide` scheme. |
| Web player (and players built on it) | The service worker keeps the poster as served next to the slide's media; offline the slide asks the player for it like its other media. |
| Tizen 5.0+ | Keeps the poster as served in `MediaCache` (`<id>__poster`) and answers the slide's request for it. |
| Others | Load the poster from the server while online, as a plain `<video poster>`. |

Android and native scale after the download, not when the slide first plays, so the first play
never waits for a decode. Web and Tizen keep the poster as the server sends it (at most 1920 on the
long side), because scaling in a browser means decoding the full picture first.

Player cleanup: a poster copy is named after its video, so the cache cleanup that removes a video
(the janitor on Android, prune and delete on native, the `MediaCache` sweep on Tizen, the pin set
on web) removes its poster with it. Half-written files (`.part`, the unscaled `.src`) are removed
when the player starts. A newer poster revision or a different screen size replaces the old copy.
