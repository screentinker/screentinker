# Trusted networks (LAN fence)

Some requests change things without anyone signing in, because the sender cannot hold a login: a
control system firing a trigger, a fire panel calling an inbound hook, a room display booking a
meeting, a staff tablet pressing Next, a customer taking a number. The link, header or code is the
only credential. A link leaks (a photo of a QR sheet, a pasted hook URL, a forwarded staff link), and
then it works from anywhere.

The LAN fence adds a second condition: the request must also come from one of your networks. It is
**off by default**. While it is off nothing changes.

Signing in to the dashboard, the API with a token, and screens talking to the server over their
device connection are never affected.

## What it covers

Each fence applies to the families you choose.

| Family | Requests | Default |
|--------|----------|---------|
| Screens | `POST`/`GET /api/trigger` and the UDP trigger port (server-side ingress, `TRIGGER_INGRESS`); room display `book` / `end` / `check-in` and its presence beacon (`/api/room-panel/<widget>/action`, `/seen`) | on |
| Inbound hooks | `/api/hooks/in/<id>/<secret>` | on |
| Staff links | "Now serving" and curbside staff actions (`/api/public/queue/s/*`, `/api/public/curbside/s/*`) | on |
| Visitor pages | taking a number, curbside check-in and cancel, the content request form (`/api/public/requests/*` writes), the meeting-room screen share code (`/api/share/join`) | off |

Plugin kiosk doors (`/api/plugin-kiosk/<plugin>/*`, for example the `family-apps` wall) are in the
**Screens** family, for reads and writes. Unlike the doors above they are never open: when no fence
covers Screens, the plugin's own trusted networks apply (default `private`, never loopback unless
named). See [docs/plugins.md](plugins.md#kiosk-doors-optional).

Visitor pages are off by default because visitors are often on mobile data, which is never your
network. Turn them on for a site where visitors use your guest Wi-Fi.

Only writes are fenced. The pages a phone polls (`GET .../state`) and the read-only view links
(`/view`, `/listen`) are not.

### Not fenced, and why

- **Screens on their device connection** (the socket, `/api/device/*`, `/api/brightsign/snapshot`,
  live publish, embedded logs, player debug logs) authenticate with the screen's own device token,
  which is a full credential for that one screen and never appears in a link. They are not "login
  free" in this sense, and a screen on 4G or at another site must keep working.
- **The trigger port on a player itself** (Android, web player and others listening on the LAN). It
  runs on the panel, not on the server, so the server never sees it. The per-device secret and the
  accept flags still apply.
- **Kiosk pages**: their buttons only navigate in the browser; nothing is written on the server.
- **Widget frame telemetry** (`POST /api/widgets/<id>/telemetry`): diagnostics held in memory for a
  minute, not an action.
- **The site cache box** (`/api/site-cache/node`): authenticated by the box token, like a device.
- **Broadcast guests** (`/api/stream-guest/*`): a remote guest joining a broadcast is off site by
  design.
- **Account and public forms** (sign in, unsubscribe, contact, feedback, hardware reports): not tied
  to a site's network.
- **Tracked QR redirects** (`/q/<code>`): a scan counter, read by phones anywhere.

## Setting it for a workspace

Settings, Trusted networks. Workspace admins (and organization owners and admins) only.

- **Networks**: one per line. An address (`192.168.1.20`), a range (`192.168.1.0/24`,
  `fd00:1234::/48`), or a word:
  - `private` (or `lan`): 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, fc00::/7
    (IPv6 unique-local) and fe80::/10 (IPv6 link-local).
  - `loopback`: 127.0.0.0/8 and ::1. Deliberately not part of `private`: a tunnel or reverse proxy on
    the server itself connects from loopback, so allowing loopback allows whatever it forwards.
  - `0.0.0.0/0` and `::/0` are refused: "everyone" is the same as the fence being off.
- **Apply to**: the families above.

An IPv4 address written the IPv6 way (`::ffff:192.168.1.5`, what a dual-stack socket reports) is
matched against IPv4 ranges. Carrier-grade NAT (100.64.0.0/10, also Tailscale) is not in `private`;
list it if you need it.

On a **hosted** server, private ranges never match: your devices reach the server from your site's
public address. List that address instead.

API: `GET` / `PUT /api/workspaces/<id>/lan-fence` with
`{"enabled": true, "cidrs": ["private"], "scopes": ["screens", "automation", "staff"]}`. A session is
required (API tokens cannot change it). Someone who cannot see the workspace gets the same 404 as an
unknown id.

There is no head office (corporate) lock on this setting: corporate mandates govern playlists and
screens, not workspace settings. Each workspace admin decides for their own site.

## Setting it for a whole self-hosted server

```
LAN_FENCE=private
LAN_FENCE_SCOPES=screens,automation,staff
```

`LAN_FENCE` takes the same entries, comma-separated. `LAN_FENCE_SCOPES` defaults to
`screens,automation,staff`; add `visitors` to fence visitor pages too. Restart to apply. A request must
pass both the server fence and its workspace's fence.

`LAN_FENCE` is **ignored on a hosted (multi-tenant) server** (`SELF_HOSTED` not `true`), with a
warning at start-up: the operator's networks are not the tenants'. If `LAN_FENCE` is set
but contains no valid network, every fenced request is refused (it fails closed) and the log says so.

## Proxies, tunnels and Cloudflare

The fence judges the address the request really came from, never one the request claims.

- The TCP peer is the client, unless the peer is a proxy you listed in `VIEW_TRUSTED_PROXIES` (the
  same list view-only network links use). Then `X-Forwarded-For` is read from the right, through the
  listed proxies only, and the first address that is not a listed proxy is the client.
- If the chain goes on past that client, the client is a proxy you did not list, forwarding someone
  else's request. Refused.
- If the peer is not a listed proxy and the request carries any proxy header (`X-Forwarded-For`,
  `Forwarded`, `X-Real-IP`, `CF-Connecting-IP`, `True-Client-IP`, `Via`, `CF-Ray`,
  `X-Forwarded-Proto`, `X-Forwarded-Host` and similar), it was relayed by something you did not list.
  Refused.
- If a listed proxy also sends `X-Real-IP` and that address is not anywhere in the chain, the proxy
  passed the caller's own `X-Forwarded-For` through untouched. Refused.
- If the address that comes out is itself a listed proxy (a proxy that forwarded without setting
  `X-Forwarded-For`, or a caller-written entry that falls in a listed range), it names no real
  sender. Refused.
- `CF-Connecting-IP` is never read. A Cloudflare you trust appends the client to `X-Forwarded-For`
  anyway.

List only the proxies themselves, never a range with other hosts in it: a listed address is
believed about whom it forwards for, so any other host in a listed range could claim to be anyone.

So, with the fence on:

- **Behind nginx, Caddy or Traefik**: list it, for example `VIEW_TRUSTED_PROXIES=127.0.0.1`, or the
  proxy container's own address on a Docker network (not the whole network: any container on it could
  then claim any address). The proxy must append to or overwrite `X-Forwarded-For`, never pass the
  caller's through. For nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` (Caddy
  and Traefik do this by default).
- **Behind Cloudflare** (proxied DNS or a Cloudflare Tunnel): list `cloudflare` (expands to
  Cloudflare's published ranges) and whatever connects to the server, for example
  `VIEW_TRUSTED_PROXIES=cloudflare,127.0.0.1` for `cloudflared` on the same box. Everyone who can reach
  Cloudflare is then judged by the address Cloudflare reports, which is correct, so a LAN device
  reaching the server through Cloudflare is judged by your site's public address, not its LAN
  address. List that public address, or point LAN devices at the server directly. Trusting
  Cloudflare's ranges trusts every request Cloudflare relays, including other Cloudflare customers'
  Workers; restrict the origin to your own zone (a Cloudflare Tunnel, or Authenticated Origin Pulls)
  so only your traffic arrives through those ranges.
- **Docker with the userland proxy** reports every client as the bridge gateway (for example
  172.17.0.1, a private address). Do not list the gateway in the fence; publish the port with
  iptables (Docker's default) so the real client address reaches the server, or put a proxy in front
  and list it.
- **A forward proxy at your site that adds `X-Forwarded-For` or `Via`** (Squid does by default) makes
  your own requests look relayed. On a self-hosted server, list it in `VIEW_TRUSTED_PROXIES`.

Nothing above changes how the rest of the server reads client addresses for rate limits and logs.

## Scale-out

The fence runs on whichever server receives the request. A replica judges the sender it saw (with its
own copy of the workspace setting, and its own `LAN_FENCE`) before it forwards a write for a copied
workspace to the primary, adding that address to `X-Forwarded-For`. The primary judges again, so on
the **primary**, list the replicas (and whatever sits in front of them) in `VIEW_TRUSTED_PROXIES`. If
you do not, writes that arrive through a replica are refused while the fence is on: they fail closed,
never open. For a room display on a replica, the replica checks the network before the panel
capability (it holds no device tokens to check it with); the primary checks the capability first.

Inbound hooks and the trigger ingress are node-local and are never forwarded.

## The UDP trigger port

UDP has no handshake, so a sender that needs no reply can forge the source address of a datagram.
The fence still checks it, and stops anything arriving with its real address, but on the UDP port it
is defence in depth, not a guarantee. Firewall that port (7847 by default) to your control network
as well; most routers already drop packets from the internet that claim a private source address.

## What a refusal looks like

- `403` with `{"error": "This action is only accepted from the trusted networks set for this site.",
  "code": "network_not_allowed"}`. The answer never names the allowed networks or the address seen.
- The trigger door answers `network_not_allowed` as a text line (control systems read lines). The UDP
  trigger port stays silent, as for any other refusal.
- The fence is checked after the link, key or code has matched, so a caller without one gets the
  door's usual answer and learns nothing about the fence.
- A refused request is recorded in the workspace's activity log as `lan_fence:refused`, at most once
  every 10 minutes per door and sender (an IPv6 sender counts by its /64), and at most 20 rows per
  door in those 10 minutes, so a sender retrying in a loop or rotating addresses cannot fill the log.
  A refused inbound hook call also shows in that hook's call history, at most once a minute. A refusal by the server fence
  for a link that matched nothing goes to the server log only.
- Changing the setting is recorded as `workspace_lan_fence_changed`.
