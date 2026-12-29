# ScreenTinker Manager for iPhone and iPad (beta)

`ios-manager/` is **ScreenTinker Manager** for iOS and iPadOS 16 or later: the same app as the
Android Manager ([manager-app.md](manager-app.md), `android-admin/`), bundle ID
`com.screentinker.manager`. It is separate from the iPad/iPhone *player* (`ios/`,
[ios-player.md](ios-player.md)).

> **Status: beta.** CI generates the project, compiles the app and both extensions, and runs the
> unit tests on an iOS simulator. Nothing has run on a real iPhone or iPad yet: screen sharing in
> particular (ReplayKit + WebRTC) cannot run in a simulator at all. See [Not verified yet](#not-verified-yet).

Like the Android app, it is a small native shell around the server's **Simple view**, so web
changes reach it without an app update. It needs a **3.0+** server.

## What it does, next to Android

| | Android (`android-admin/`) | iOS (`ios-manager/`) |
|---|---|---|
| Your servers (check `/api/status` ≥ 3.0, switch, Remove) | `ServerActivity` | `ServersView` |
| Simple view, user agent `ScreenTinkerManager/<v>` | WebView | `WKWebView` (`applicationNameForUserAgent`) |
| `window.STManager` bridge | `addJavascriptInterface` (every frame) | message handler, **top frame of the server's own origin only** |
| Outside links, Advanced, Admin, Settings | Custom Tab | `SFSafariViewController` |
| Single sign-on (PKCE hand-off, `screentinker-manager://sso`) | Custom Tab + intent filter | `ASWebAuthenticationSession` (no URL type registered) |
| Upload picker | Android photo picker | WebKit's own picker (no photo-library permission) |
| "Show on a screen" from Photos | `ACTION_SEND` → upload → "Which screens?" | **Share Extension** → upload → the app opens "Which screens?" when next in front |
| Share my screen (signed in, or a meeting-room code) | MediaProjection + libwebrtc, foreground service | **Broadcast Upload Extension** (ReplayKit) + libwebrtc |
| `screentinker://share?server=…&code=…` links | intent filter | URL type `screentinker` |
| Scan the screen's QR | Play services code scanner | VisionKit `DataScannerViewController` |
| Delete account (store rule) | Your servers → Delete account… | the same (App Store guideline 5.1.1(v)) |
| Languages | 10 | the same 10, generated from the Android strings |

The dashboard needs no change: it already recognises the app by the user-agent token and uses the
bridge's functions where they exist (`frontend/js/utils.js` `inManagerApp`).

## How the pieces fit

Three targets, one App Group (`group.com.screentinker.manager`) and one shared Keychain group
(`<TeamID>.com.screentinker.manager.shared`):

- **Manager** (the app). Saves the servers in the App Group. After each page load, and whenever
  the app leaves the foreground, it copies the dashboard's session (`localStorage.token`) for that
  server into the shared Keychain, or deletes the copy once signed out. That is the only way an
  extension can act as the signed-in person: it cannot read the web view.
- **ManagerShare** (Share Extension, "Show on a screen"). Up to 50 photos and videos. It uploads to
  the server the app is on, with that session, after the same `hidden_pages` check as Android
  (member groups that hide Content). A share extension cannot open its app, so it leaves the new
  ids in the App Group and says "Open ScreenTinker Manager to choose the screens". The app opens
  `#/simple/upload?ids=…` the next time it is in front, for 30 minutes and for that server only.
- **ManagerBroadcast** (Broadcast Upload Extension). iOS starts a screen broadcast only from its
  own button (`RPSystemBroadcastPickerView`). So the app shows *"Share your screen to <host>?"*. On
  **Share my screen** it writes one **pending start** to the shared Keychain (host, and the code or
  the picked screens with the session), then shows the system button. When the person presses
  Start Broadcast, the extension takes the start (once, within 3 minutes), spends the code or
  starts the share, and streams to every leg: the same signalling as Android and the browser
  (`ShareProtocol`, docs/screen-share.md). It reports progress through the App Group, and the
  app's **Stop sharing** sets a flag the extension checks every second. The red status bar and
  Control Center stop it too.

The extension has about 50 MB of memory, so it sends the picture at 15 frames a second with the
long side at most 1280 px (Android: 24). Hardware H.264 through WebRTC's default encoder factory.
No audio is ever captured or sent.

### Differences from Android worth knowing

- **International domain names** in a share link are shown as punycode (`xn--…`), as on Android
  (`URLComponents.encodedHost`), so a look-alike never passes as the real name. A name Foundation will
  not parse at all is refused.
- **After a Photos share** the person opens the app themselves (see above).
- **Each Start** needs the person's tap on iOS's own button. iOS asks every time, by design.

## Not verified yet

Checked: the project builds, and the unit tests pass on a simulator in CI. The shared parsing logic
also ran under Linux Swift. Not checked, and needing a real device and a real server:

- The Broadcast Extension end to end: memory under the 50 MB limit, frame orientation (the
  ReplayKit → `RTCVideoRotation` mapping), ICE through TURN, and Stop from the app.
- The Share Extension with large videos (an extension can be ended by iOS during a long upload).
- Single sign-on through `ASWebAuthenticationSession` against Google and a SAML provider.
- The Keychain hand-off with real entitlements (CI builds are unsigned, so the shared group is not
  in force there).

## The `/share` page

The `/share` page's **Share my screen with the ScreenTinker app** button is still Android-only (an
`intent:` link with a Play Store fallback). On an iPhone without the app, a `screentinker://` link
just fails. The button can be offered on iOS once the app is on the App Store, with its App Store
link as the fallback. Until then, iPhone users scan the QR with the app, or the app types the
address and code.

## Building

```sh
brew install xcodegen
cd ios-manager && xcodegen generate     # ScreenTinkerManager.xcodeproj (generated, not committed)
open ScreenTinkerManager.xcodeproj
```

Set your team under Signing for all three targets. WebRTC comes from Swift Package Manager
(`stasel/WebRTC`, exact version in `project.yml`). Licence: [licensing.md](licensing.md#the-iphoneipad-apps).

Strings: `ios-manager/Shared/Resources/*.lproj/Localizable.strings` are generated from the Android
app's `strings.xml` (same keys, same eleven languages) plus a few iOS-only strings. After changing
either, run `python3 ios-manager/scripts/strings-from-android.py`. CI fails if they are out of date.

## Apple Developer setup (once)

1. Identifiers: App IDs `com.screentinker.manager`, `com.screentinker.manager.share`,
   `com.screentinker.manager.broadcast`.
2. An App Group `group.com.screentinker.manager`, enabled on all three.
3. Keychain sharing is the `keychain-access-groups` entitlement in `project.yml`; with automatic
   signing Xcode adds the capability.

## Distribution

- **TestFlight first.** The `TestFlight` workflow archives the Manager scheme (the extensions are
  embedded), signs it and uploads it from CI: [ios-testflight.md](ios-testflight.md).
- **App Store review notes:** the app is a client for the customer's own ScreenTinker server.
  Supply a test server, an account, and a screen to share to (a browser tab on `/player` works).
  Explain the broadcast: it only streams after the person confirms the host and presses iOS's
  Start Broadcast, and only to that ScreenTinker screen.
- **Account deletion:** in-app, as on Android (Your servers → Delete account…, or the Simple view
  menu). Web link: `https://screentinker.com/delete-account`.
- **Privacy:** the person's sign-in, and the photos and videos they pick, go to the server they
  chose. While they share their screen, its picture goes peer to peer to the screen they confirmed:
  never stored, and never sent to a third party. No ads, no analytics. Camera: taking a photo or
  video for upload, and scanning the screen's QR.
- **In-app purchases:** none. Plans, upgrade prompts and the sponsor ask stay out of the app, as
  on Android (the dashboard hides them for the `ScreenTinkerManager/` user agent).
