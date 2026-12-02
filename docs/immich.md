# Immich albums

[Immich](https://immich.app) is a self-hosted photo and video server. ScreenTinker can sync one
Immich **album** into a workspace's content library, like a SharePoint, Google Drive or server
folder: add photos to the album and they appear on your screens, take them out and they leave.
It suits a kitchen or family wall, a lobby "team photos" loop, or an event album.

| In the album | In ScreenTinker |
|---|---|
| A new photo or video | Added to the library, like an upload |
| A photo or video removed from the album (or moved to Immich's trash) | Taken out of the album's playlist. Deleted from the library, unless something else uses it (another playlist, a schedule, a video wall, a screen's default content or a direct assignment), in which case it stays. |
| A RAW file, audio or any other type | Not synced, and counted as skipped |

The album keeps a **playlist** in file-name order, published after each sync that changes it
(unless your workspace requires approval, then it waits for review). Items you add to that
playlist yourself are kept, after the album's photos. Everything else works as described for
[folder syncs](cloud-documents.md#sharepoint--onedrive-folder-sync): sync every 15 minutes by
default (5 to 1440), **Sync now**, plan storage and the server's upload limit, and **up to 500
photos and videos per album** (while an album holds more, the sync adds and updates but removes
nothing).

Synced types: JPEG, PNG, GIF, WebP, BMP, AVIF and HEIC/HEIF photos; MP4, WebM and MOV videos. The
**original** file is copied, exactly as it was uploaded to Immich, except for **HEIC/HEIF photos**
(an iPhone's default): screens cannot show HEIC, so the album syncs a JPEG (or WebP) copy that
Immich already made of each one, named `.jpg` (or `.webp`) in the library. That needs the key's
`asset.view` permission. Nothing is converted by ScreenTinker or by any outside service: the copy
comes from your own Immich, at the address you entered, like every other request of the sync.

- By default Immich keeps only a **preview** copy: 1440 pixels on the short side (unless changed
  in Immich's image settings). Fine for a 1080p screen.
- **For 4K screens, turn on full-size copies** in Immich: **Administration → Settings → Image
  Settings → Full-size image** (off by default), then run **Generate thumbnails** for all assets
  (Administration → Jobs) so photos uploaded earlier get one too. The next sync replaces each
  preview with the full-size copy, once. Photos without a full-size copy keep using the preview.

An iPhone's HEVC videos play only on screens whose player can decode them, the same as uploading
them by hand.

## 1. Create an API key in Immich

In Immich, open **Account Settings → API Keys → New API Key**. Give it these permissions (or
**all**): `album.read`, `asset.read`, `asset.download`, and `asset.view` for HEIC photos (see
above). Copy the key: Immich shows it once.

The sync sees what that Immich user sees: their own albums and albums shared with them. A key
from a dedicated "screens" user with the album shared to it keeps the rest of your library out of
reach.

## 2. Add the album (an organization owner or admin)

In the content library, open **SharePoint, OneDrive, Google Drive & Immich folders…**, then **Add a
folder → From: Immich album**:

1. **Immich server address**: the address you open Immich at, for example
   `https://photos.example.com` or `http://192.168.1.20:2283`. An album link from the browser's
   address bar works too.
2. **Immich API key**: the key from step 1.
3. **Load albums**, choose the album, and **Add folder**. The first sync starts at once. The list
   holds the user's own albums and the albums shared with them. Instead of choosing, you can paste
   the album's link (from the browser's address bar in Immich) into **Or paste the album's link**.

The key is stored **encrypted** with that one album sync (several albums may use different
servers or keys). No answer from ScreenTinker ever contains it: the dashboard only knows whether a
key is stored. To replace it (a revoked key, or a sync imported from another server), open
**Change API key** on the album; the new key is checked against Immich before it is saved.

## Immich on your own network

Every request to Immich goes through the server's outbound guard, which refuses private addresses
by default. If Immich runs on your LAN, the server's operator allows it (and only it) with:

```bash
OUTBOUND_ALLOW_HOSTS=immich.lan            # a name, or
OUTBOUND_ALLOW_HOSTS=192.168.1.20          # an address or a CIDR
```

See [outbound-requests.md](outbound-requests.md). Until then, adding the album says "This server
will not connect to that address". Cloud metadata addresses stay blocked whatever is set.

Redirects are not followed (an API key must not travel to another address). If Immich sits behind
a proxy that redirects `http://` to `https://`, enter the `https://` address.

## Troubleshooting

| The sync says | What to do |
|---|---|
| Immich did not accept the API key | The key was deleted or mistyped. Create a new one and use **Change API key**. |
| The Immich API key is not allowed to do this | Give the key `album.read`, `asset.read` and `asset.download` (or all). |
| Immich could not find the album | The album was deleted, or is no longer shared with the key's user. Nothing was removed. |
| This server will not connect to that address | Immich is on a private network: see above. |
| Could not find a server by that name | The name in the address does not resolve on the ScreenTinker server (a typing mistake, or a name only your own computer knows). Use Immich's IP address. |
| That address does not answer like Immich | Enter the address you open Immich at, without a path such as `/photos`. |
| Immich did not answer over https at that address | Immich is served on `http://`: enter it that way. |
| This server does not trust Immich's https certificate | A self-signed certificate: use the name the certificate is for, Immich's `http://` address on your own network, or give Node the certificate with `NODE_EXTRA_CA_CERTS`. |
| A HEIC photo: ... asset.view | Give the key the `asset.view` permission too, so the JPEG copy can be synced. |
| A HEIC photo whose JPEG copy Immich has not made yet | Immich is still processing a new upload. The next sync picks it up. |
| Immich no longer has a full-size copy of this HEIC photo | "Full-size image" was turned off during a sync. The next sync takes the preview. |
| Immich answered with a redirect | Enter the exact address Immich is served at (often `https://`). |
| N not media (skipped) | RAW, audio or other files in the album. Nothing to do. |
| removals paused (listing incomplete) | Immich's search listed fewer items than the album holds (archived or locked items are not listed by it). New and changed photos still sync; photos taken out of the album stay until every item is listed. Unarchive the album's items, or move them out of the locked folder. |

A failed sync never removes anything: the screens keep showing what they had.

## For developers

`server/lib/immich.js` (provider `immich` in `server/lib/cloud-folders.js`). Immich API calls, with
the `x-api-key` header: `GET /api/albums` and `GET /api/albums?shared=true` (owned and shared albums,
merged by id), `GET /api/albums/{id}?withoutAssets=true` (the `assetCount`), `GET /api/albums/{id}`
(its `assets`, for an album of at most 1000 items), `POST /api/search/metadata` with `albumIds`, paged,
for a larger album or when the album answer carries no asset list (or fewer than `assetCount`), and
`GET /api/assets/{id}/original`. For a HEIC/HEIF photo, each sync sends
`HEAD /api/assets/{id}/thumbnail?size=fullsize`: a 200 with a JPEG/WebP type means Immich has a
full-size copy (downloaded with GET, tagged `<checksum>:fullsize`); Immich's redirect to
`size=preview` (setting off, or not regenerated) is never followed, and the preview is downloaded
instead (tagged `<checksum>:preview`). The tag changes only when that answer does, so a photo is
downloaded again only when it changes or its copy does. The listed size of a copy is its own
(Content-Length, or unknown for a preview), never the HEIC original's; the download's byte cap
enforces the server's limits. Immich 3 answers every album the user can see on both album lists
and no `assets` on `GET /api/albums/{id}`, so the search lists the album there. A file's change
tag is the asset's checksum. The key lives in `cloud_folders.api_key_enc` (lib/secretbox), on the mesh replication
blocklist, and is dropped from trust exports.
