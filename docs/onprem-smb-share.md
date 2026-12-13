# Media from a Windows (SMB) file share

For an on-premises server whose media lives on a Windows file server or NAS: staff drop images
and videos into a folder on the share (say `\\fileserver\Signage\Lobby`), and the screens show
them. Replacing a file there updates the screens; deleting it takes it off them.

ScreenTinker does not speak SMB. The Linux kernel does: you mount the share with `cifs-utils`, and
the kernel handles the connection and its authentication. ScreenTinker only reads files from a
folder on its own disk.

Who may create, change or delete files and folders on the share stays with the file server: its
share and NTFS permissions, your AD groups, and its own file auditing. ScreenTinker reads the share
and never writes, renames or deletes anything on it, so it can (and should) use a read-only
account and a read-only mount.

There are two ways to use a share. **Pattern A is the one to use.** Pattern B is a niche option.

- [Pattern A: sync a folder on the share into the library](#pattern-a-sync-a-folder-on-the-share-into-the-library-recommended)
- [Pattern B: keep the library itself on a share](#pattern-b-keep-the-library-itself-on-a-share-optional)
- [Mounting the share on Linux](#mounting-the-share-on-linux)
- [Docker](#docker)
- [Troubleshooting](#troubleshooting)

## Pattern A: sync a folder on the share into the library (recommended)

1. Mount the share read-only at its own path, for example `/mnt/signage`
   ([how](#mounting-the-share-on-linux)).
2. Tell the server it may read there, in its environment:

   ```
   SERVER_FOLDER_ROOTS=Signage=/mnt/signage
   ```

   `Signage` is the label people see in the dashboard; the host path is never shown. Several roots
   are comma-separated (`Signage=/mnt/signage,Events=/mnt/events`). Without a label, the folder's
   own name is used. Restart the server.
3. In the dashboard: **Content library → Add → Google / Microsoft → A SharePoint, OneDrive, Google
   Drive or server folder → Open folder sync → Add a folder**, choose
   **From: Server folder**, browse to the folder (for example `Signage/Lobby`), and add it. An
   organization owner or admin adds folders; editors can sync, pause or stop them. Add one sync per
   screen group (one folder for the lobby screens, one for the cafeteria, and so on), each keeping
   its own playlist, and assign that playlist to the screens.

> ⚠️ **Mount the share at a separate path such as `/mnt/signage`. Never mount it on top of the
> server's existing `uploads` or `uploads/content` folder** on a server that already has media.
> A mount hides every file that was in that folder: the library still lists them, but the files are
> gone from the server's point of view and screens stop playing them. That is pattern B, and it is
> only for a fresh install.

> ⚠️ **Every workspace on the server can pick folders under `SERVER_FOLDER_ROOTS`.** It is meant for
> an on-premises server run by one organization. Leave it unset on a server shared by several
> organizations (it is never set on the hosted service). Unset, the option does not exist: the API
> refuses it and the dashboard does not show it.

### What a sync does

| On the share | In ScreenTinker |
|---|---|
| A new image, video or audio file | Copied into the library, added to the folder's playlist |
| A file copied over again under the **same name** | The library item is **replaced**: same item, new revision, every screen's cached copy is evicted |
| A file renamed | The old name is removed and the new name is added (a rename is a remove plus an add) |
| A file deleted | Taken out of the playlist, and deleted from the library if nothing else uses it |
| A subfolder (with **Include subfolders**, up to 5 levels) | Its files sync too, in folder then file-name order |
| Office files, PDFs, other files | Not synced; counted in the summary as "not media" |
| Dotfiles, `~$` Office lock files, `Thumbs.db`, `desktop.ini`, `.DS_Store`, `$RECYCLE.BIN` | Ignored |
| A link (symlink, junction) | Never followed; counted in the summary |
| A hard-linked file (more than one name for the same file) | Skipped; counted in the summary |
| A name with a backslash (possible only when created on the Linux side) | Skipped; counted in the summary |

- **Space is used twice.** Files are copied into the library (`uploads/content` under the data
  directory), so the server needs room for a copy of everything it syncs. Storage quotas and the
  server's `MAX_FILE_SIZE` apply exactly as to uploads.
- **Interval:** every 5 to 1440 minutes (default 15). **Sync now** on the folder runs one at once.
- **What counts as a change:** the file's size and modification time (plus its change time, where
  the file server reports one; Samba reports it as equal to the modification time, so in practice
  it is size and modification time). Saving a file, or copying a different file over it, is
  detected. Explorer, robocopy and `docker cp` copy the **source's** modification time, so a
  replacement goes unnoticed only when it has exactly the same size **and** the same modification
  time as the file it replaces, for example restoring an older copy of the very same file. Deleting
  the old file first does not help over SMB. If that happens, give the replacement a new name (the
  old item is removed and the new one added), or open and save it so its modification time moves.
  Changing only a file's attributes or permissions on the share may re-copy it once.
- **Files still being copied:** a file whose modification time (or change time) is within the last
  60 seconds is left for the next sync, and the summary says how many are waiting. A large video
  dropped onto the share therefore appears one sync after the copy finishes, never half-copied.
  `SERVER_FOLDER_SETTLE_SEC` changes the 60. A time more than two minutes in the future (the file
  server's clock is ahead) does not hold a file back; a file that changes while it is being copied
  is refused and copied again at the next sync.
- **Limits:** up to 500 media files per synced folder and 200 subfolders, as for the cloud providers.
  Over a limit, the first ones sync and nothing is removed.
- **Audit:** every file a sync adds, replaces or removes writes an entry to the workspace activity
  log (`cloud_folder.file_add`, `cloud_folder.file_replace`, `cloud_folder.file_remove`) with the
  file's path under the root (`Signage/Lobby/welcome.mp4`), its size and modification time, and the
  library item it changed. Together with file auditing on the file server, that answers "who put
  this on the screens, and when".
- **Approvals:** if the workspace requires review before publishing, the folder's playlist changes
  wait as a draft, as for any other sync. A file removed from the share stays in the library while
  the published playlist still shows it, and is deleted by the first sync after the change is
  approved.
- **One sync at a time:** server folder syncs run one after another, and the folder picker makes at
  most one request at a time to each root (a second one is answered "the share is not responding").
  A share that stops answering blocks the calls made to it, and Node runs file calls on a small pool
  of threads (4 by default) that also serves the server's own files. A folder-picker request that
  gets no answer within 15 seconds is answered "the share is not responding", and every further
  request for that root gets the same answer at once until the call still waiting on the share
  returns (when the share answers or the kernel gives up), so an outage never takes more than one
  thread per root. If several roots live on
  different file servers, `UV_THREADPOOL_SIZE=16` in the server's environment leaves more room.
- **Names:** characters Windows does not allow (`< > : " | ? *`) in names created on the Linux or
  NAS side appear mangled through SMB, as 8.3-style names such as `_U5DLU~R`. Name files and folders
  from Windows.

### One playlist per subfolder: a folder is a sign group

Tick **One playlist per subfolder** when adding the folder, and point it at the folder that holds
one folder per group of screens:

```
\\fileserver\Signage\Screens\
    Lobby\          -> playlist "Lobby"
    Cafeteria\      -> playlist "Cafeteria"
    Library\        -> playlist "Library"
```

- Each folder directly inside becomes a playlist named after it (up to 100 characters), created at
  the first sync that sees it, even while it is still empty. Assign it to the screens once. Two
  folders with the same name (possible in Google Drive) get "Lobby" and "Lobby (2)".
- At most **50** subfolder playlists per synced folder; any more are listed in the summary, and
  their files are synced into the library without a playlist. Playlists are only created from a
  complete listing (not while the folder is over the 500-file or 200-subfolder limits).
- Its files, and those in folders below it, fill that playlist in folder then file-name order.
  Files directly in the synced folder go to the folder's own playlist (if **Keep a playlist** is on).
- A file moved from one folder to another moves to the other playlist.
- To clear a sign, delete the files from its folder and leave the folder in place: its playlist
  becomes empty. (If every folder that had files goes empty at once, the sync refuses, see below.)
- A folder that is **deleted or renamed** on the share: its playlist is **frozen**. It keeps
  showing what it last showed, is no longer updated, and its files stay in the library (a screen
  may still be assigned to it). The summary says so. Delete the playlist by hand when it is no
  longer needed.
- A folder that comes back under the same name, in any upper or lower case (`Lobby` renamed to
  `lobby`), takes its old playlist back; what the playlist showed while frozen is replaced by the
  folder's files. A folder renamed to a different name gets a new playlist; reassign the screens.
- Turning the option off freezes the subfolder playlists the same way.

Who can create those folders is decided on the file server (share and NTFS permissions), so adding
a sign group needs no ScreenTinker account at all. Creating, freezing and reviving a subfolder
playlist is recorded in the activity log too (`cloud_folder.subfolder_playlist_create`,
`cloud_folder.subfolder_playlist_freeze`, `cloud_folder.subfolder_playlist_revive`). This option
works for SharePoint and Google Drive folders as well; there a subfolder is followed by its id, so a
rename keeps its playlist.

### If the share drops

An unmounted mount point is an **empty directory**, and "the folder is empty" must never be read as
"everything was deleted". So:

- A root must be a **mount point** (on a different filesystem from its parent directory). If the
  share is not mounted, the sync fails with "not a mounted share right now" and changes nothing. For
  a root that is an ordinary directory on a local disk, set `SERVER_FOLDER_REQUIRE_MOUNT=false`. When
  the mount is required, the root must be the mount point itself (`/mnt/signage`), not a folder
  inside it; pick the folder inside it in the dashboard.
- Any error reaching the share (the folder is missing, `EIO`, `EHOSTDOWN`, permission denied) fails
  the sync with the reason and **removes nothing**. The next sync tries again.
- A listing with **no files anywhere in the tree** while files were synced from it fails the sync
  and removes nothing. That is checked across all subfolders, because an unmounted mount point can
  still contain the (empty) folders the share once had. To clear every screen on purpose, leave any
  one file in the tree (a `readme.txt` will do), or stop syncing the folder.
- With **One playlist per subfolder**, if every subfolder that had files is empty at the same time
  (two or more), the sync also fails and removes nothing. Clearing some signs while others keep
  their files is fine.
- Right before removing anything, the sync checks again that the root is still the mounted share.

The screens keep playing what they already have throughout.

### Several servers (scale-out)

Every node that runs syncs needs the **same mount at the same path** and the same
`SERVER_FOLDER_ROOTS`. A node without `SERVER_FOLDER_ROOTS` simply leaves server folder syncs to the
nodes that have it. Only one node syncs a given folder at a time.

## Pattern B: keep the library itself on a share (optional)

Instead of syncing, the library's own storage folder (`content` inside the uploads directory) can
live on a share. This is rarely what you want:

- Files in it are stored under generated names (`3f2c...e1.mp4`). **Do not add, edit, rename or
  delete files there**; upload through the dashboard. Nothing dropped into it appears in the library.
- **Only for a fresh install, or after moving the existing files onto the share first** (stop the
  server, copy `uploads/content` onto the share keeping names and timestamps, then mount it). See
  the warning in pattern A: mounting over a folder that has files hides them.
- The mount must be **in place before the server starts**, and must be read-write for the service
  account. Do not use `nofail` here without ordering the server after the mount.
- **Never put the database (`db/`) or the whole data directory on a share.** SQLite over SMB corrupts.
- Every screen download and every thumbnail read goes over the network to the file server: expect
  higher latency and load on it.

Where the folder is:

| Install | Library storage folder |
|---|---|
| From source / `scripts/install-service.sh` (no `DATA_DIR`) | `server/uploads/content` in the checkout |
| `DATA_DIR` set | `$DATA_DIR/uploads/content` |
| `UPLOADS_DIR` set | `$UPLOADS_DIR/content` |
| Docker image | `/data/uploads/content` in the container |

Mount the share at exactly that path (fstab line as below, without `ro`, with `file_mode=0640` and
`dir_mode=0750`).

## Mounting the share on Linux

Install the client:

```bash
sudo apt install cifs-utils        # Debian / Ubuntu
```

Ask the Windows admins for a **dedicated service account** (for example `svc-signage-read`) with
**read-only** rights on the share (pattern A). Put its credentials in a file only root can read,
never in `/etc/fstab`:

```bash
sudo install -d -m 0700 /etc/screentinker
sudo install -m 0600 /dev/null /etc/screentinker/smb-credentials
sudoedit /etc/screentinker/smb-credentials
```

```
username=svc-signage-read
password=the-password
domain=EXAMPLE
```

Create the mount point and add one line to `/etc/fstab` (one line, shown wrapped):

```
//fileserver.example.org/Signage  /mnt/signage  cifs  credentials=/etc/screentinker/smb-credentials,vers=3.1.1,seal,ro,uid=screentinker,gid=screentinker,file_mode=0440,dir_mode=0550,nosuid,nodev,noexec,_netdev,nofail,x-systemd.automount  0  0
```

- `uid=` / `gid=`: the account the ScreenTinker server runs as. For a source install that is the
  `User=` in its systemd unit (`systemctl cat screentinker`); `scripts/install-service.sh` uses
  the account that ran it. In Docker the server runs as uid and gid 1001 (`uid=1001,gid=1001`;
  see [docker.md](docker.md#the-user-the-server-runs-as)).
- `vers=3.1.1,seal`: SMB 3.1.1 with encryption on the wire. Lower `vers` only if the file server
  cannot do 3.1.1.
- `ro`: pattern A never writes to the share. Leave it out only for pattern B.
- `_netdev,nofail,x-systemd.automount`: boot does not hang or fail when the file server is
  unreachable; the share mounts on first access.
- Keep `serverino` (the default; do not add `noserverino`). With `noserverino` the client makes up
  inode numbers that change on every reconnect. ScreenTinker no longer uses inode numbers to detect
  changes for that reason, but other tools (backup, `find -inum`, anything that tracks files by
  inode) are confused by it.
- `seal` works against a stock Samba server as well as Windows (AES-128-GCM is negotiated); no
  setting is needed on the server side.

Mount and check:

```bash
sudo mkdir -p /mnt/signage
sudo systemctl daemon-reload
sudo mount -a
ls /mnt/signage                    # triggers the automount
findmnt /mnt/signage               # should show a cifs line (the autofs line alone means not mounted)
sudo -u screentinker ls /mnt/signage/Lobby    # readable as the service account
```

Then set `SERVER_FOLDER_ROOTS` in the service's environment. For a systemd install:

```bash
sudo systemctl edit screentinker
```

```
[Service]
Environment=SERVER_FOLDER_ROOTS=Signage=/mnt/signage
```

```bash
sudo systemctl restart screentinker
```

### Kerberos instead of a password

On a server joined to the domain (`realm join` with sssd), the mount can use Kerberos and no
password file: `sec=krb5` in place of `credentials=`, with a keytab for the machine or a service
principal and `cruid=` naming the account whose ticket is used. The rest of the line is the same.
Ticket renewal (k5start or sssd) is then your responsibility; when the ticket lapses the share
becomes unreadable, the syncs fail with the reason, and nothing is removed.

## Docker

Mount the share **on the host** as above, then bind it into the container. In
`docker-compose.yml`:

```yaml
services:
  screentinker:
    environment:
      SERVER_FOLDER_ROOTS: "Signage=/mnt/signage"
    volumes:
      - st-data:/data
      - type: bind
        source: /mnt/signage
        target: /mnt/signage
        read_only: true
        bind:
          propagation: rslave
```

- `propagation: rslave` lets the container see the share when the host mounts it after the
  container started (or remounts it after an outage).
- On a Docker host, use `x-systemd.before=docker.service` in place of `x-systemd.automount` in the
  fstab line, so the share is mounted before containers start.

**Or let Docker mount it** (no fstab line; Docker mounts the share when the container starts), with
the local volume driver:

```yaml
services:
  screentinker:
    environment:
      SERVER_FOLDER_ROOTS: "Signage=/mnt/signage"
    volumes:
      - st-data:/data
      - signage:/mnt/signage:ro
volumes:
  st-data:
  signage:
    driver: local
    driver_opts:
      type: cifs
      device: "//fileserver.example.org/Signage"
      o: "username=svc-signage-read,password=the-password,domain=EXAMPLE,vers=3.1.1,seal,ro,uid=1001,gid=1001,file_mode=0440,dir_mode=0550,nosuid,nodev,noexec"
```

- `uid=` and `gid=` must be **numbers** here: Docker passes the options to the kernel directly,
  without the `mount.cifs` helper that turns names into numbers, and a name fails with `EINVAL`.
  1001 is the user the server runs as in the image. ⚠️ A share set up with `uid=0,gid=0` for an
  earlier image (which ran as root) is unreadable with `file_mode=0440,dir_mode=0550` now: change
  them to 1001 (`docker compose down`, `docker volume rm <project>_signage`, `docker compose up -d`).
- ⚠️ The password is stored in the volume's options and is shown by `docker volume inspect`
  to anyone who can run Docker commands on the host. Use a read-only account that can read nothing
  but the signage share.
- Changing `driver_opts` needs `docker compose down`, `docker volume rm <project>_signage`, then
  `docker compose up -d`.
- Inside the container a bind mount always counts as a mount point, even when the host share is
  not mounted. The "no files anywhere" guard above is what protects that case.
- The library is in the `st-data` volume (`/data/uploads/content`), see [docker.md](docker.md).
  Never bind the share over `/data` or `/data/uploads`.

## Troubleshooting

- **"not a mounted share right now"**: `findmnt /mnt/signage` shows no cifs line. Check `mount -a`,
  the credentials, and `journalctl -b | grep -i cifs`. For a root on a local disk, set
  `SERVER_FOLDER_REQUIRE_MOUNT=false`.
- **"No files were found anywhere in the folder, but N file(s) were synced from it"** or **"All N
  subfolders that had files are empty now"**: usually the share is not mounted (in Docker: mounted
  on the host after the container started without `rslave`). If you emptied it on purpose, leave
  one file in it.
- **Pages of the dashboard load slowly while the share is down**: calls to a share that stopped
  answering wait for the kernel's timeout. See "One sync at a time" above for `UV_THREADPOOL_SIZE`.
- **"The server is not allowed to read ..."**: the mount's `uid=`, `file_mode=` or `dir_mode=`, or
  the service account's rights on the share.
- **"is not reachable (EHOSTDOWN)"** or **(EIO)**: the file server or network is down. The sync
  tries again at its next interval; nothing was removed.
- **`mount error(13)`**: wrong user, password or domain. **`mount error(95)`**: the server does not
  support the requested `vers=`.
- **A file does not appear**: is it an image, video or audio file? Was it changed in the last minute
  (it shows as "still being copied")? Is its name hidden (starts with `.` or `~$`)? Is it a link?
  The folder's **Details** list the reasons.
- **"Server folder" is not offered**: `SERVER_FOLDER_ROOTS` is not in the server's environment, or
  every root in it was refused (the server log says why: not absolute, a duplicate label, or a path
  that is, contains or is inside the server's own data). Check with
  `systemctl show screentinker -p Environment` or `docker compose exec screentinker printenv`.
