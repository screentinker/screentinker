# Kitchen wall: Photo memories

One of your photos in a mounted frame, with a caption and a small clock and date. Make one slide
per photo and put them in a playlist for a slideshow of family memories. Part of the **Kitchen
wall** pack (Today, Photo memories, Dinners and notes, Night mode).

**Kind:** slide (declarative, no code runs). Works on every ScreenTinker player that shows slides.

![preview](thumbnail.png)

## Settings

| Setting | Type | Default |
| --- | --- | --- |
| Photo | image | `photo.svg`, a drawn sample lake scene: replace it with your own photo |
| Photo fit | select | Fill the frame (crops the edges). Use Whole photo for portrait photos |
| Small heading | text (22) | `Memories` |
| Caption | text (26) | `Summer at the lake` |
| When or where | text (60) | `Last August, our first swim of the year` |
| Clock timezone / Date language / Clock format | timezone / locale / select | the screen's own / 12-hour |
| Background / Frame / Text / Accent colour | colour | `#14181D` / `#F4EEE3` / `#F4EEE3` / `#F2B36B` |

**Light or dark.** The defaults are a dark wall that lets the photo glow. For a light one use
background `#EFE8DC`, frame `#FFFFFF`, text `#1E2A32` and accent `#9A3F18`. Both pass the WCAG AA
contrast check. No text is ever placed over the photo, so any photo reads well.

Licence: MIT (see `LICENSE`). The sample picture is original artwork drawn for this template (see
`NOTICE`).
