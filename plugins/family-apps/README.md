# Family apps (home kit)

An optional plugin pack for a kitchen or family wall on a self-hosted ScreenTinker:

- **Chores and reward coins.** The people in your family, chores per person with a coin value and
  the weekdays they are due, an append-only coin ledger, and a reward list. A child asks for a reward
  (on the wall or in the dashboard); a parent approves it, and only then do the coins move.
- **Grocery list and dinner planner.** A shared list, and one dinner per day for the next two weeks.
  The wall shows "Tonight's dinner".
- **Notes board.** Short notes pinned to the wall.

Inspired by NetworkChuck's [The Burrow](https://github.com/theNetworkChuck/the-burrow) (MIT).
Reimplemented for ScreenTinker (Node and vanilla JS instead of Bun, TypeScript and React); no code
was copied.

It is not part of the core product and does nothing unless you install and enable it.

## Install

1. Set `PLUGINS_ENABLED=true` and restart (see [docs/plugins.md](../../docs/plugins.md)). Without it
   none of this plugin exists: no pages, no API, no wall door, no files.
2. The plugin ships in `plugins/family-apps` in a git checkout. On another install, copy this folder
   to `$DATA_DIR/plugins/family-apps`, or zip it and upload it in **Admin > Plugins** for a platform
   admin to approve.
3. In **Admin > Plugins**, enable **Family apps**, then restart.

The data lives in `$DATA_DIR/plugin-data/family-apps/` (or `$PLUGIN_DATA_DIR/family-apps/`), one
JSON file per workspace, named by a hash of the workspace id. Back it up with the rest of `DATA_DIR`.
Nothing personal is in this folder of the repo: no names, no seed data, no keys.

## Pages

They appear in the dashboard sidebar under **Plugins**, for workspace editors and admins (the
"parents"). Workspace viewers can read the data through the API but cannot change anything. Every
workspace has its own family; nothing is shared between workspaces.

| Page | What |
|------|------|
| **Chores and coins** | Today's board (mark done, undo), reward requests (approve, deny), people, chores, rewards, and the coin ledger with reverse and adjust. |
| **Groceries and dinner** | The grocery list, and a dinner per day for the next 14 days. |
| **Notes board** | Pin and remove short notes. |
| **Family wall setup** | The time zone that decides what "today" is, the wall key, ready-made wall links, and the slide fields. |

Use first names or nicknames for people. There are no PINs and no accounts for children.

### The coin ledger

Every coin movement is a ledger entry: a chore done (`chore`), a reward approved (`reward`), a
parent's adjustment (`adjust`), or a `reversal` of an earlier entry. Entries are never edited or
deleted, and the API has no route that could. To fix a mistake, reverse the entry (an equal and
opposite entry that points at it; each entry can be reversed once) or add an adjustment with a
reason. Unticking a chore today is a reversal too. A balance is the sum of a person's entries.
Removing a person keeps their entries.

A reward request moves no coins. Approving it adds a `reward` entry for the cost, and only if the
balance covers it. Denying it moves nothing. Requests are only approved in the dashboard; the wall
can only ask.

### Limits

12 people, 200 chores, 50 rewards, 200 grocery items, 30 notes, 5 open reward requests per person,
and 20,000 ledger entries per workspace (years of daily chores). Names up to 40 characters, chore and
reward titles 80, grocery items 80, dinners 120, notes 280, ledger reasons 120. A chore is worth 1 to
1,000 coins; a reward costs 1 to 100,000. Dinners are kept from 14 days back to 62 days ahead.

## Putting it on a wall

Two ways, and you can mix them.

### 1. A touch wall or tablet (interactive)

On **Family wall setup**, click **Make a new key**. The key is shown once, with links like:

```
https://your-server/plugins/family-apps/wall.html?view=all#key=fk_...
```

`view` is `all`, `chores`, `dinner`, `notes` or `grocery`. Open the link in the wall's browser, or
add it to a playlist as a **Webpage** widget. The wall refreshes every 30 seconds. On it, people tap
a chore to tick it off (tap again to undo), ask for a reward, and add or tick grocery items. That is
all the wall can change.

The key sits after `#`, so the browser never sends it in a URL or a log; the page sends it in a
header. Making a new key turns the old one off; **Turn off the wall key** stops every wall.

### 2. Slides on any screen (display only)

Add a data source in **Data sources** of type **Family apps** (set *Refresh every* to 1 minute), then
use its fields in a slide as `{{ds:<slug>.<field>}}`:

| Field | Value |
|-------|-------|
| `today` | Today's date, `YYYY-MM-DD`, in the time zone from setup |
| `tonight_dinner`, `tomorrow_dinner` | Planned dinners |
| `dinner_0` ... `dinner_6` | Today and the next six days |
| `notes_text` | All notes, separated by a dot |
| `note_1` ... `note_N`, `notes_count` | Notes one by one (N is *Notes to expose*, default 6) |
| `grocery_list`, `grocery_count` | Unticked grocery items |
| `chores_done`, `chores_total`, `chores_left` | Today, everyone |
| `rewards_pending` | Requests waiting for a parent |
| `members_count` | People |
| `member_1_name`, `member_1_coins`, `member_1_done`, `member_1_total`, `member_1_progress` (`2/5`), `member_1_percent`, `member_1_chores_left` | Per person, `member_1` to `member_N` (N is *People to expose*, default 6) |

Slides refresh when the values change, at the source's refresh interval. This works on every player,
including ones that cannot run a web page.

## The LAN fence

The wall has no login, so its door (`/api/plugin-kiosk/family-apps/*`) only answers requests from
your own networks. ScreenTinker core checks this before the plugin sees the request, for reads and
writes alike:

1. If the server fence (`LAN_FENCE`) or this workspace's fence (**Settings > Trusted networks**)
   covers **screens**, that fence decides. See [docs/lan-fence.md](../../docs/lan-fence.md).
2. Otherwise the plugin's own setting applies: **Admin > Plugins > Family apps > Wall networks**.
   Empty means `private` (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, and IPv6 local ranges). It
   accepts the same entries as a fence: ranges such as `192.168.1.0/24`, single addresses, `private`,
   and `loopback`.

The wall is never unfenced. A request from anywhere else gets `403 network_not_allowed`, and so does
one that arrives through a proxy or tunnel the server does not trust (set `VIEW_TRUSTED_PROXIES` for
your own reverse proxy). Loopback is not trusted unless you name it, because a tunnel on the server
itself connects from loopback.

So a leaked wall link is useless from outside your network, and anyone inside your network who has
it can tick chores, ask for rewards and edit the grocery list. They cannot approve rewards, change
the ledger, or reach another workspace.

## Security notes

- Everything people type is shown as text (`textContent`), on the pages and on the wall; nothing is
  turned into markup. Slide values go through the slide renderer's escaping.
- Every input has a length and range cap, checked on the server.
- The dashboard API is behind the dashboard session and checks the role on each route. The
  workspace always comes from the session (or, on the wall, from the key), never from the request.
- The wall key is stored only as a SHA-256 hash.
- No new dependencies.

## Uninstall

Disable it in **Admin > Plugins** and restart. The data stays in
`$DATA_DIR/plugin-data/family-apps/` until you delete that folder. Data sources of type
*Family apps* stop resolving.
