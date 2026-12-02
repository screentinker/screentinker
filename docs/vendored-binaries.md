# Vendored binaries

A few binary files are committed to the repository instead of being fetched at build time. This
page says what each one is, where it came from and how to check that the copy in the tree is the
genuine upstream file. It exists mainly for the OpenSSF Scorecard **Binary-Artifacts** check,
which flags every checked-in binary: the check cannot tell a reviewed, verifiable binary from an
unknown one, so the provenance is recorded here instead.

The rule for adding a new one: record its upstream source, version and sha256 here (or in the
README next to it), and give a reproducible way to fetch and compare it.

## Gradle wrapper jars

| File | Wrapper jar | Distribution it downloads (`gradle-wrapper.properties`) |
| --- | --- | --- |
| `android/gradle/wrapper/gradle-wrapper.jar` | Gradle 8.5 | `gradle-8.5-bin.zip` |
| `android-admin/gradle/wrapper/gradle-wrapper.jar` | Gradle 8.5 | `gradle-8.11.1-bin.zip` |

Both jars are byte-identical, the official Gradle 8.5 wrapper:

```
sha256 d3b261c2820e9e3d8d639ed084900f11f4a86050a8f83342ade7b6bc9b0d2bdd
```

The wrapper jar is only a small bootstrapper that downloads and starts the distribution named in
`gradle-wrapper.properties`, so an 8.5 jar running Gradle 8.11.1 (android-admin) is normal and
supported. Regenerating it with `./gradlew wrapper` would swap in the 8.11.1 jar; that is fine
too, as long as it is a genuine release jar.

**How CI validates them.** The `android-test` job in `.github/workflows/ci.yml` runs
`gradle/actions/wrapper-validation` (pinned by commit SHA) before anything executes `./gradlew`.
It hashes every `gradle-wrapper.jar` in the repository and fails the job unless each hash is in
Gradle's published list of genuine wrapper jars. A tampered or unknown jar therefore stops CI
before it runs.

**Checking by hand.** Gradle publishes the checksum of every wrapper jar:

```sh
curl -fsSL https://services.gradle.org/distributions/gradle-8.5-wrapper.jar.sha256; echo
sha256sum android/gradle/wrapper/gradle-wrapper.jar android-admin/gradle/wrapper/gradle-wrapper.jar
```

The three hashes must be equal. For any other version, the URL is listed as
`wrapperChecksumUrl` in <https://services.gradle.org/versions/all>.

**Updating.** Run `./gradlew wrapper --gradle-version <x.y.z>` in the project directory (twice:
the first run updates the properties, the second the jar and scripts), check the new jar against
`gradle-<x.y.z>-wrapper.jar.sha256` as above, and commit the jar, `gradlew`, `gradlew.bat` and
the properties together. CI's wrapper validation repeats the check on the PR.

## pdf.js WebAssembly codecs (`frontend/vendor/pdfjs/wasm/`)

The dashboard renders an uploaded PDF to images in the uploader's browser with pdf.js; the three
`.wasm` files are its optional image codecs, needed by scanned PDFs. Background, licences and the
CSP note are in [`frontend/vendor/README.md`](../frontend/vendor/README.md#pdfjs).

- **Upstream:** the `pdfjs-dist` npm package, version **6.3.289** (the same version as
  `pdf.min.mjs` and `pdf.worker.min.mjs`, and as `PDFJS_VERSION` in
  `frontend/js/components/pdf-pages.js`). Source: <https://github.com/mozilla/pdf.js>.
- **Tarball:** <https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.3.289.tgz>, registry
  integrity
  `sha512-ZHjSVpDa3D6izMq8/04lvkhkATUmL9px6ChPaXc1k6nU2Mrhlg1/7F0bdUqCwUjw3NsPTfPZsMDUU6ZIcRaeQw==`.
- **Files** (copied unmodified from `package/wasm/` in that tarball):

  | File | Codec | sha256 |
  | --- | --- | --- |
  | `openjpeg.wasm` | OpenJPEG (JPEG 2000) | `004a0e62db930ba9ff2a22212f4554d0bb57a0635a8287caf70f98117cee14ba` |
  | `jbig2.wasm` | JBIG2 | `e6bee67724a7b5436fe8162638e3708cfc8d52b6342db69a49715e30ff27cfdc` |
  | `qcms_bg.wasm` | qcms (ICC colour) | `663d86126d5f5fcb1c61490f94353e2a8375660b8c5498ab3ebab5a34b08800e` |

**Verifying.** `npm pack` checks the tarball against the registry's integrity hash, so comparing
the vendored files with the tarball's is enough:

```sh
REPO=$PWD
cd "$(mktemp -d)" && npm pack pdfjs-dist@6.3.289 --silent && tar xzf pdfjs-dist-6.3.289.tgz
for f in openjpeg jbig2 qcms_bg; do
  cmp package/wasm/$f.wasm "$REPO/frontend/vendor/pdfjs/wasm/$f.wasm" && echo "$f.wasm ok"
done
```

The two `.mjs` files can be checked the same way after dropping the trailing
`//# sourceMappingURL=` line from the tarball's copies (the vendored copies have it removed).

**Updating.** Follow "Regenerate / update" in the pdfjs section of
[`frontend/vendor/README.md`](../frontend/vendor/README.md#pdfjs), which replaces the `.mjs`
files, the three `.wasm` files and their licence files together. Then update the version, the
tarball integrity (`npm view pdfjs-dist@<version> dist.integrity`) and the three sha256 values on
this page.

## Other checked-in binaries

Not covered by this page yet, listed so that they are not forgotten:

- `brightsign/media-tools/ffmpeg.gz`, `ffprobe.gz`: FFmpeg 7.1.1 built by us, LGPL; provenance and
  build notes in [`brightsign/media-tools/README.md`](../brightsign/media-tools/README.md).
- `frontend/vendor/segmenter/*.bin`: model weights converted from MediaPipe; source and converter
  in [`frontend/vendor/README.md`](../frontend/vendor/README.md#segmenter).
- `frontend/flash/bin/*/*.bin` and `server/firmware/*/firmware.bin`: ESP32 firmware images for the
  embedded displays (see [`embedded-renderer.md`](embedded-renderer.md)).
