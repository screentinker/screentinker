# Running the signer

All commands run on the host: `docker exec screentinker-signer node /app/signer.js <command>`.

| When | Do |
|---|---|
| First start | `backup > signer.json`, `enforce on`, then `backup` once more so the file has blocking on. Keep it off the server. |
| Every week | A fresh `backup`: it also holds which screen belongs to which customer. |
| After every upgrade | Update the signer together with the server: it only signs message types it knows. |
| Planned change for more than 25 customers in 10 minutes | `limit playlist=500` first, back to `limit playlist=25` after. |
| A held playlist | `alerts` says why. If it was really you, raise the limit and publish again. |
| A screen is sold or moved to another customer | `forget <screen id>`; the next playlist sets its new owner. |
| Moving screens to another server | `allow-move https://new.address` first. |
| New machine | Put back `signer.json` BEFORE the first start: `docker run --rm -i -v <key volume>:/key <image> node /app/signer.js restore < signer.json`. |
| Only the paper key is left | The same command with the key file. Blocking comes back on; screen owners are learned again from the first playlist. |
| Self-hosted and the key is lost for good | With your own lock (below): start a new signer and send `all-clear "why" <new signer id>`. Without it: at each screen, save the same server address again (Android), or reset the player. |
| Room codes on screens stop after `enforce on` | `allow-move https://address.people.use`. An address used before blocking is already known. |

`alerts.sh` mails new alerts; run it every minute as root on the host. Someone who is root on the host can stop it, so it is a
warning for a hacked app or account, not for a hacked host. For that there is the lock (`ops/emergency/emergency.sh`).

## Running ScreenTinker yourself

**Everything here is optional.** Without a signer (`SIGNER_SOCKET` not set) the server and every player work as they always have, and no
screen contacts anyone but your server. With a signer, it makes its own key on first start and your screens remember it: you need no key,
certificate or account from us, and our emergency lock does not work on your screens.

**Your own emergency lock** (optional) lets you stop your screens from obeying a hacked server:

1. On your own computer, not the server: `emergency.sh init`. Keep the paper backup it asks for.
2. Run `ops/lock-relay/relay.js` on any machine that is NOT the ScreenTinker server, with `EMERGENCY_PUB=/path/emergency.pub`. It holds no secret.
3. On the signer: `own-lock <the one-line public key> https://your.relay` (a second relay address may follow). Then a fresh `backup`.
4. Screens learn it with their next playlist. Practise once: `LOCK_URL=https://your.relay emergency.sh lock "drill"`, then `all-clear "drill over" same`.

Each screen keeps the FIRST lock key it learns, so someone who takes over your signer cannot swap it. Lose the key while screens are locked
and each one has to be reset by hand. LG screens do not support your own lock yet: their shell never sees the signed playlist.

**Player updates** are signed with the offline release key, so a server that was broken into has no program of its own to offer. Android
checks its own APK signature. The other packages carry `<package>.sig.json`, made by `scripts/finalize-release.sh` (one passphrase for all;
it first compares what CI built with the tagged source, and does not finish a release without the signatures).

| Player | Who checks | A screen that blocks unsigned content |
|---|---|---|
| Pi, Windows | the root helper, on its own copy | installs only a signed release, never an older one |
| LG | the app, on the copy already saved on the panel | reports only, for now |
| BrightSign | the page on the card, which writes down the one package the host may install | reports only, for now |

LG and BrightSign refuse once `SIGNED_UPDATES` in `tizen/js/trust.js` (and its copy in `webos/js/`) says so. Turn each on only after a signed
update was seen to install on a real panel or player: a screen that refuses every update cannot be repaired from afar. A screen that does not
block installs as before. A refused update never stops playback, and turning blocking off lets a screen update again. An automatic rollback
(`lib/ota-rollout.js`) is an older version, so a Pi or Windows screen that blocks does not follow it: ship a fixed release instead.

The Pi package is built again in every image and checkout; those copies have no signature. The release's own one replaces them: in a git install
through `scripts/upgrade.sh`, in Docker through the players layer. Without that layer, screens that block get no Pi update from the image.
If you build and serve your own packages and block unsigned content, put your own keys in (below) and sign them with `ops/release-key.sh`.
LG updates need the SCAP library in the app (`webos/vendor/README.md`); sign the build you made with it as `lg` or `lg-local`.

**LG screens** start the player that checks only after their server has shown that it signs; until then nothing changes for them. If that
player cannot start five times in a row on a screen that blocks, it shows a card, takes an update if there is one, and tries again every
ten minutes. Entering the server address again at the screen starts over.

**The lock service** (`lock.screentinker.com`) is asked by every screen on our hosted service, also while nothing is signed: that is what
makes a lock possible at all. A screen waits for it at a start only if it has answered that screen before. Self-hosted screens never ask it.

**Building your own players:** the published source holds our public keys and builds as it is. A fork that publishes its own updates puts its
own keys in the four files named in `ops/check-player-keys.py`.

## The browser check (optional, off until you turn it on)

Without it the signer signs new content up to its limits, whoever put it there. With it, content that is new for a customer is signed only
when an approved browser of one of that customer's people signed for it. Nobody clicks anything for that: it happens on every save. Only when
what was saved also holds something new that this person did not put there, the dashboard names it and asks first.

The first time somebody uses a new browser they get an email with three links: **add** this browser, use **only** this one, or **reject** it.
Signing in with a passkey the signer knows approves somebody's very first browser right away, and one that was approved before but not
used for months. Every other new browser waits for the email: the server chooses which browser a passkey is asked about, so a hacked one
could name its own. A rejected browser stays rejected. Reordering, scheduling and removing need no browser.

1. `browser-links https://your.server`: where the links in the emails open. Only you can set this, not the server. It has to be https. A server
   on plain http does not get this check, and everything there goes on as before.
2. Send the emails, as root every minute: `MAIL_FROM=screens@your.domain /opt/screentinker/ops/signer/mail.sh`. **Not through a mailbox the
   ScreenTinker server can open**: a hacked server would read the links there and approve itself. Use a separate account that can only send.
3. `browser-check watch`. Nothing is refused yet. The signer learns who works for which customer, and people approve their browsers.
   Its log says `NO BROWSER yet` for everything it would have held.
4. After some weeks: a fresh `backup`, then `browser-check on`. It says how many people, passkeys and
   API keys it learned from the server: look through `people` once. From then on nobody is added that way, also not after an `off`.

| When | Do |
|---|---|
| Anything goes wrong | `browser-check off`. Everything is signed as before, at once. |
| Somebody cannot get at their email | Call them, compare the code on their screen, `browser-accept their@address ABC-123`. `browsers` lists all. |
| The check was off for a long time | `browser-check watch`, `browser-relearn`, and after some weeks `browser-check on`. |
| An API key was taken back | Nothing. The signer forgets it within ten minutes, also when an account was disabled or deleted. |
| Somebody's address changed | `person-email <user id> <address>`. Until then mail goes to the old one, on purpose. |
| A customer adds content through the API | Nothing. Their API key vouches for it, for that customer only: the signer knows the fingerprint of every key an approved browser created, and of those that existed during `watch`. |
| A customer adds content by plugin or synced folder | `browser-auto <organization id>`: no browser needed, the ordinary limits stay. |
| Alert `HALFWAY` | Half of a limit is reached; nothing is held yet. If it is normal growth, raise it as the alert says. |
| Support staff or a new person cannot publish | A colleague gets an email to let them in. Or `person-allow <user id> <organization id>`. |

What it does not stop: a hacked server while somebody with an approved browser is saving (the server also delivers the page), a hacked
server that keeps an API key after a customer used it (for that customer only), and changed
words or pictures inside a widget the signer already knows. Remote control, overlays and screen sharing keep their own limits. A dashboard
opened over plain http cannot be approved: browsers do not allow keys there.

## The signer on its own machine (optional)

On the same box, someone who gets full root can reach the signer's key. On its own machine they cannot. The signer still has no network
port: its machine opens an SSH tunnel TO the server, so the server never has a login to the signer.

Use a machine you control. The signer sees everything it signs, including screen PINs and Wi-Fi passwords.

**On the ScreenTinker server**, as root. `tunnel` may only create the socket; the app's own user (here `screentinker`) may only use it:

```
groupadd signgrp && useradd -m -s /usr/sbin/nologin -g signgrp tunnel && usermod -aG signgrp screentinker
echo 'd /run/st 2750 tunnel signgrp' > /etc/tmpfiles.d/st-signer.conf && systemd-tmpfiles --create
cat > /etc/ssh/sshd_config.d/st-signer.conf <<'CONF'
Match User tunnel
    PasswordAuthentication no
    AuthorizedKeysFile /etc/ssh/tunnel_keys
    AllowStreamLocalForwarding remote
    # Socket tunnels need this too. The key itself is not allowed any network port (permitlisten below).
    AllowTcpForwarding remote
    StreamLocalBindMask 0117
    StreamLocalBindUnlink yes
    PermitTTY no
    X11Forwarding no
    AllowAgentForwarding no
    ClientAliveInterval 5
    ClientAliveCountMax 2
    ForceCommand /bin/false
CONF
```

`/etc/ssh/tunnel_keys`, one line: `restrict,port-forwarding,permitlisten="127.0.0.1:1" ssh-ed25519 AAAA...`

Then `sshd -t`, reload ssh, and start ScreenTinker with `SIGNER_SOCKET=/run/st/sign.sock`.

**On the signer's machine**, kept running by whatever restarts services there:

```
ssh -N -i ~/.ssh/tunnel -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=5 -o ServerAliveCountMax=2 \
    -R /run/st/sign.sock:/run/sign/sign.sock tunnel@your.server
```

To move an existing signer, use `backup` and `restore` (above): the key stays the same, so screens notice nothing. Never run both at once.
If the tunnel drops, screens with blocking on keep their last good content and refuse changes until it is back.
