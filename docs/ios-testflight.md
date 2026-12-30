# iPhone/iPad apps on TestFlight (no Mac needed)

The `TestFlight` workflow (`.github/workflows/testflight.yml`, script `scripts/ios-testflight.sh`)
archives the player (`ios/`) and the Manager (`ios-manager/`) on a GitHub macOS runner, signs them
with an App Store Connect API key and uploads them to TestFlight. Xcode signs "in the cloud": it
registers the extension IDs and profiles it needs and uses Apple's managed certificates, so there
is no certificate, `.p12` or profile file to make, store or renew.

| App | Bundle ID | Extensions |
| --- | --- | --- |
| ScreenTinker (player) | `com.screentinker.player` | none |
| ScreenTinker Manager | `com.screentinker.manager` | `.share`, `.broadcast`; App Group `group.com.screentinker.manager` |

## One-time setup

Everything here works from a browser on any computer.

1. **Apple ID with two-step verification.** Create one at account.apple.com if needed. A phone
   number for text messages is enough; no Apple device is required.
2. **Apple Developer Program** ($99 a year) at developer.apple.com/programs/enroll.
   - *Individual*: fastest, the App Store shows the person's legal name as the seller.
   - *Organization*: the company is the seller; needs a D-U-N-S number and takes days.
   Apps can be transferred to another developer account later.
3. **Team ID**: developer.apple.com/account, Membership details (10 characters).
4. **Identifiers** (developer.apple.com/account/resources/identifiers):
   - App IDs, type App, explicit: `com.screentinker.player` and `com.screentinker.manager`.
   - App Groups: `group.com.screentinker.manager`.
   The extension IDs and the capabilities are added by Xcode on the first upload.
5. **App records** in App Store Connect (appstoreconnect.apple.com, Apps, +, New App), platform iOS:
   - Name `ScreenTinker`, bundle ID `com.screentinker.player`, SKU `screentinker-player`.
   - Name `ScreenTinker Manager`, bundle ID `com.screentinker.manager`, SKU `screentinker-manager`.
   (Names are unique across the App Store; add "Signage" or similar if one is taken. The name can
   change later.)
6. **API key**: App Store Connect, Users and Access, Integrations, App Store Connect API. The first
   time, request access (the account holder accepts at once). Generate a Team Key named
   `GitHub TestFlight` with access **Admin** (cloud-managed signing needs it). Note the **Key ID**
   and the **Issuer ID**, and download the `.p8` file: Apple lets you download it only once.
7. **GitHub environment and secrets** (repository admin). The environment can only be used from
   `main`, so a branch cannot borrow the key:

   ```bash
   R=screentinker/screentinker
   gh api -X PUT repos/$R/environments/testflight \
     -F 'deployment_branch_policy[protected_branches]=false' \
     -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/$R/environments/testflight/deployment-branch-policies -f name=main -f type=branch
   gh secret set APPLE_TEAM_ID --env testflight          # paste the Team ID
   gh secret set ASC_KEY_ID    --env testflight          # paste the Key ID
   gh secret set ASC_ISSUER_ID --env testflight          # paste the Issuer ID
   gh secret set ASC_KEY_P8    --env testflight < AuthKey_XXXXXXXXXX.p8
   ```

   Then keep the `.p8` somewhere private (it cannot be downloaded again) or revoke and regenerate
   the key if it is lost.

## Uploading a build

```bash
gh workflow run testflight.yml -f app=both      # or app=player / app=manager
gh run watch
```

Or Actions, TestFlight, Run workflow, on `main`. The commit's own CI run must have finished green first
(`scripts/release-gate.js --commit`). Each run gets a new build number
(run number × 10 + attempt), so re-runs never collide. The version shown to testers is
`MARKETING_VERSION` in each `project.yml`.

After the upload Apple processes the build (usually 5 to 30 minutes), then it appears under the
app's TestFlight tab. The export-compliance question is already answered:
`ITSAppUsesNonExemptEncryption` is `false` in both apps.

## Testers

- **Internal** (up to 100 people on the App Store Connect team): add them under Users and Access,
  then to an internal group in TestFlight. Builds are available at once, no review.
- **External** (anyone, for example a public link for the community): create an external group,
  add the build, fill in Test Information (what to test, a contact email) and turn on the public
  link. The first build of each app goes through Beta App Review (usually about a day).
  Both apps need a server to do anything, so give the reviewer one in the review notes: a hosted
  test account for the Manager, and for the player a pairing code and where to enter it.
- Testers install Apple's TestFlight app on their iPhone or iPad and open the link. Builds expire
  after 90 days.

## When something fails

- **No account / no profile / "requires a development team"**: a secret is wrong or missing, or the
  key is not Admin.
- **Bundle ID not found or app record missing**: steps 4 and 5.
- **"The bundle version must be higher"**: a build with that number was already uploaded; run the
  workflow again (the number goes up).
- A pull request that changes the pipeline runs the same script without secrets: an unsigned
  Release archive for a device, which catches build problems before an upload is attempted.
