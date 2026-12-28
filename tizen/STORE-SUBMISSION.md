# Samsung Apps TV — Seller Office submission notes

What to build, what to enter, and what the QA tester needs. Written after the 2026-09-18 pre-test
failure and a review of the app against Samsung's certification checklist; updated 2026-12-14
after the V2.5.1 document-review rejection and the 3.3.2 resubmission. The checklist itself:

- Mandatory features: https://developer.samsung.com/smarttv/develop/development-checklist/mandatory-features.html
- Common test cases (CO-xx-nn): https://developer.samsung.com/smarttv/develop/development-checklist/common.html
- Launch checklist: https://developer.samsung.com/tv-seller-office/checklists-for-distribution/launch-checklist.html
- Application UI Description: https://developer.samsung.com/tv-seller-office/checklists-for-distribution/application-ui-description.html
- Certification Q&A: https://developer.samsung.com/tv-seller-office/faq/certification-process.html

## 1. The package

```bash
./build-wgt.sh --store ScreenTinker    # -> ScreenTinker-store.wgt (consumer manifest, see README)
```

- **Sign with the `ScreenTinker` profile, never `STSamsung`.** Seller Office binds the app ID
  (3202609048626, `ScrnTinkr1.ScreenTinker`) to the **author certificate** of the first accepted
  upload: `st_author.p12` (CN ScreenTinker, Milwaukee, issued by Tizen Developers CA, SHA-256
  `02:5F:15:2C:99:63:E2:6B:…`). Every accepted upload (2.1.4, 2.5.1, 3.3.2) used it. A package
  signed with the Samsung author certificate (`STSamsung`) fails the pre-test with *"Author Signature:
  author signature information … is set incorrectly"* (seen 2026-12-14).
- The same profile's distributor is the SDK's *Tizen Public Distributor Signer* (a test CA, expired
  in 2022). Seller Office accepts it.
- **The author certificate was renewed on 2026-12-27 and is valid until 2041-12-07.** The original one in
  `st_author.p12` ends on 2027-01-01, together with the Tizen authority that issued it. Samsung does not
  move an app to another certificate and takes no updates signed with an expired one, but it accepted the
  renewed one: same key, same name, issued by the new authority from the Tizen SDK's
  `certificate-generator` 0.1.6. 3.5.0 passed the pre-test with it on the existing app.
- `build-wgt.sh --store` puts it in by itself (`store-cert/apply.py`, needs Python 3 and openssl) and checks
  both signatures. **Do not re-sign the package afterwards**, that would bring the old certificate back.
- Keep `st_author.p12` and its password backed up. The renewed certificate is for that key, and without the
  key the app has to be registered again under a new name and ID.
- TV check: the Tizen 4.0 emulator installs the package fresh and as an update over one with the old
  certificate, the Tizen 7.0 emulator accepts the new authority. A 2017 TV was reported to refuse the authority's
  first version (0.1.5), so watch the oldest model groups.
- Bump `version` in `config.xml` for every upload; Seller Office refuses a version it has seen.
- `<name>ScreenTinker</name>` must equal the store's default-language title character for character.
- **A version used in a beta test can never be released.** Give the beta its own version number and the
  release a higher one. Create the beta first: a model group that already has the same or a higher version
  submitted cannot be chosen for a beta.
- Check a package before uploading: `unzip -p ScreenTinker-store.wgt author-signature.xml` and read
  the first `X509Certificate` with `openssl x509 -inform DER -noout -subject -fingerprint -sha256`.

## 2. The tester cannot pair without an account — solve it in Verification Info

Samsung's certification FAQ names missing test credentials as the leading cause of rejection. The
app's first screen is a pairing code that only a ScreenTinker dashboard can consume, so the tester
needs, per model group requested:

- A **test account on the hosted server** (`https://screentinker.com`): e-mail already verified
  (hosted sign-up hard-blocks otherwise), **not a trial** (the trial-expiry sweep would downgrade it
  mid-certification), device quota ≥ 5, no geo restriction.
- A playlist named **"Samsung QA"** already published in the account: 3 images + 1 MP4 with audio,
  10 s each. There is no "default playlist for new displays" — the tester assigns it once after
  pairing (step 3 below), which is one click on the display's page.

Created 2026-09-18 on the hosted server: `qa@screentinker.com` (Enterprise = unlimited displays, no trial, e-mail verified),
playlist `6320764a-7358-4212-b702-3afa6e3cca7e`. The password is held by the owner, not in the repo.

Put in the *Verification Info* comment and the UI Description "Use Cases" (fill in the password;
it is not kept in the repository):

```
ScreenTinker is a digital signage player. The TV shows content that is managed from a web
dashboard, so testing needs a dashboard account. Test account (hosted service, email verified,
Enterprise plan, no trial limits, unlimited screens):

  Dashboard: https://screentinker.com
  Email:     qa@screentinker.com
  Password:  <PASSWORD>

The account already contains a published playlist named "Samsung QA" (3 images and 1 video with
audio, 10 seconds each).

1. Launch the app. The Server URL field is already filled in with https://screentinker.com.
   Do not change it. Press OK on Connect (or Go on the on-screen keyboard).
   (The address can be edited because some customers run their own ScreenTinker server.)
2. A 6-digit pairing code appears on the TV, with a QR code.
3. On a PC, sign in at https://screentinker.com with the test account. Go to Screens, choose
   "Add screen", and enter the 6-digit code. (Or scan the QR code with a phone and sign in.)
   The TV leaves the pairing screen within about 5 seconds.
4. The TV now shows "No content assigned yet". This is expected: the screen is paired but
   nothing has been assigned to it. In the dashboard, open the new screen and assign the
   "Samsung QA" playlist. Playback starts on the TV within a few seconds.
5. Playback is full screen and loops continuously. As a signage player, it keeps the screen
   saver off while content plays.
6. If the TV is turned off, or the app is closed before pairing is finished, the same pairing
   code is shown again on the next launch, until the screen is paired.
7. Return during playback opens "Exit ScreenTinker?" (Exit / Change server / Cancel).
   Return on the Server URL screen exits the app. The Exit key exits from anywhere.
8. Network loss: a "Reconnecting…" message appears and content already downloaded keeps
   playing. When the network returns, the message clears and the TV reconnects by itself.

Several TVs can be paired to the same account at the same time; each shows its own code.
Remote keys used: OK, Up/Down, Return, Exit.
```

Before each submission: sign in as `qa@screentinker.com` once, check that it is still Enterprise
and verified, and that the "Samsung QA" playlist still exists.

### Why step 6 is spelled out (V2.5.1 rejection, 2026-12-14)

Document review rejected V2.5.1 on 26TV_BASIC5 and 26TV_BASIC2 (Tizen 10): *"The application didn't
displayed the sync code after connecting on the server."* Cause (QA tv2-1, fixed in #1217): a TV that
has registered but was never claimed ("half paired") and then restarts got `status: 'online'` from
the server, and the 2.x player showed "No content assigned yet" instead of the code. Lab TVs keep
app data between test rounds, so reviewers meet this case. Reproduced on the Tizen 7 emulator
against a 3.3.2 server: 2.5.1 shows "No content assigned yet"; 3.3.2 shows the same code again after
a power cycle, on the same device row, and plays once claimed. The 3.3.2 player reads the server's
`pair_link` as "not claimed", which production 3.3.2 sends because `APP_URL` is set. The server half
of #1217 (answering `provisioning`) removes that dependency once it is deployed.

## 3. UI Description form

| Field | Enter |
|---|---|
| Remote keys used | Return, Exit only. No colour, number or media keys. No keyboard functions. |
| Language options | English only (setup/pairing UI is English; idle/error strings follow the TV language). |
| Ads / TIFA | None. |
| Samsung Checkout | None — Free. |
| Smart View / caption / TTS | N/A — no video controls, no on-screen text video. |
| Player information | HTML5 `<video>` (H.264/AAC MP4, HLS via `<video>`); AVPlay for rotated video; no DRM. |
| Multitasking | Supported: media pauses on hide and resumes on show (`js/player.js` suspend/resume). |
| Category | Information (or Lifestyle). Not Video — restricted for public sellers. |

## 4. Assets

- Logo 1920×1080 (32-bit PNG, transparent) + background 1920×1080 (24-bit PNG/JPG)
- Icon 512×423 PNG
- Four 1920×1080 JPG screenshots ≤ 500 kB: setup, pairing, image playback, video playback
- Privacy-policy URL; support e-mail `support@screentinker.com` (must match `config.xml`)

## 5. Known gaps

Fixed: multitasking resume (CO-MT-01), Return-key exit popup (CO-US-05), unused privileges removed
from the store manifest, dead `tizen.power` call removed (2026-09-18); D-pad focus on the setup
screen, Up/Down between the address and Connect (CO-UI-06); the pairing code after a restart while
unclaimed (QA tv2-1, #1217).

Still open:

- **Network-loss message (CO-CN-01/02):** on socket loss the app shows "Reconnecting…" and keeps
  playing cached content, but never says "no network". If certification flags it: register
  `webapis.network.addNetworkStateChangeListener` (privilege `network.public`, already declared); on
  GATEWAY_DISCONNECTED show "No network connection: showing saved content" and stop cycling uncached
  items through errors; on GATEWAY_CONNECTED dismiss it and reconnect.
