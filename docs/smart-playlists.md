# Smart playlists

A smart playlist picks its own items from your content library by rules, instead of you adding
items by hand. Tick **Smart playlist** when you create a playlist, or open a smart playlist and press
**Edit rules**.

Rules can match on:

| Rule | Matches |
| --- | --- |
| **Tag** is / is not | content tagged (or not tagged) with a tag, such as `lobby` |
| **Detail** equals, contains, is set... | a `key=value` detail on the content |
| **Type** is / is not | image, video, audio, live stream, YouTube, web page, other |
| **Folder** is (or inside) / is not | a library folder, including its subfolders |
| **File name** contains / does not contain | part of the file name |
| **Date** taken / uploaded on this day in earlier years | see "On this day" below |

Choose whether content must match **all** or **any** of the rules, the order (by name, newest or
oldest first), the most items to include (up to 500) and how long each image shows.

The editor previews what matches as you change the rules. Rule changes go live when you **Publish**.
Once published, the playlist updates by itself when content is added, tagged, expired or deleted.
In a workspace that requires approval, newly matching content waits for an approved release, and
content that stops matching comes off screens straight away.

## "On this day"

Add a **Date** rule to make a memories wall: each day the playlist plays the photos and videos from
today's month and day in earlier years.

- **taken on this day in earlier years** uses the date a photo or video was **taken** where the file
  records one, and the date it was **uploaded** (or synced) otherwise.
  - Photos: the EXIF capture date (`DateTimeOriginal`) of JPEG and TIFF files, which is what phones
    and cameras write. PNG, WebP, HEIC and screenshots usually carry none and use the upload date.
  - Videos: the container's creation date (Apple's local creation date where present).
  - JPEG and TIFF photos uploaded before this feature are read once, in the background, shortly
    after the server starts, if their file is on the server's own disk (or a share mounted as its
    uploads folder). A photo that cannot be read at that moment (a share that is down) is tried
    again at the next start. Photos stored only in a bucket (S3 or another storage backend) are not
    read, and keep their upload date. Videos uploaded before this feature keep their upload date
    until you replace the file.
- **uploaded on this day in earlier years** always uses the upload or sync date.

Only photos and videos match a date rule. Combine it with other rules as usual, for example
**Date** taken on this day **and** **Folder** is "Family".

Synced folders (Google Drive, SharePoint and OneDrive, a server folder) work exactly like uploads:
each synced file is read for its capture date when it is copied in. Note that for a synced file the
upload date is the day it was first synced, so a newly connected album has no "uploaded on this
day" history until it has been in the library for a year; use **taken on this day** for those.

The editor and the playlist page show which day is being played, in which time zone, and label each
item "taken 2019" or "uploaded 2019".

### Which day, and when it changes

A smart playlist is worked out once, on the server, and every screen on it gets the same list, so
there is one "today" per playlist. **Day changes at midnight in** decides where:

- **Automatic** (the default): the time zone of the screens that play the playlist, directly or
  through a playlist that contains it. A screen's zone is the one set on the screen, otherwise the
  one its player reports. If the screens are in several zones, the zone most of them are in is used,
  and the editor says so. With no screens yet, the server's time zone is used.
- A named time zone, for a playlist whose screens are spread over several zones, or to be explicit.

The playlist changes a few seconds after local midnight, and is checked again every five minutes
in any case. The screens restart the playlist once, when the new day's list is published; nothing
is sent on days that would not change anything. Many playlists that turn over at the same midnight
are updated in small batches, so screens do not all fetch their new photos in the same second.

**29 February**: in a year without one, photos from 29 February show on 28 February, together with
that day's own. In a leap year they show on the 29th.

### When nothing matches today

**When nothing matches today** chooses what plays on a day with no memories:

- **Play nothing**: the playlist is empty for the day. Put it inside another playlist (for example
  your normal family loop) and that playlist simply plays its other items on empty days.
- **Play the other rules' matches, any date**: the same rules without the date rule, for example
  everything in the "Family" folder. Needs at least one rule besides the date rule.
- **Play a folder**: everything in a folder you choose (and its subfolders).

### Limits

- Screens that are offline keep the day's list they last received until they reconnect.
- In a workspace that requires approval, a smart playlist refresh may only remove items, so an
  "On this day" playlist there changes only when a release is approved. Use it in a workspace
  without approval for a wall that changes by itself every day.
- Capture dates are read from JPEG/TIFF EXIF and video creation dates. Other formats use the upload
  date. A camera with a wrong clock gives a wrong date; the upload date is used when the file has
  none at all.
