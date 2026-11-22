'use strict';

/*
 * The players layer finalize-release.sh pushes over the release image tags (source guard).
 *
 * CI pushes the image before the signed APK exists, so without this step every Docker install
 * says "APK Not Available". The step must: run last, be skippable, skip itself cleanly without
 * docker buildx or a registry login, push the same tags and platforms release.yml does, build on
 * the CI image by digest, and verify what it pushed.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const SCRIPT = read('scripts/finalize-release.sh');
const LAYER = read('docker/Dockerfile.players');
const RELEASE = read('.github/workflows/release.yml');
const image = SCRIPT.slice(SCRIPT.indexOf('THE PLAYERS IMAGE LAYER'));

test('the image step exists and runs after the uploads and the completeness gate', () => {
  assert.ok(image.length < SCRIPT.length, 'the players image section is present');
  const at = SCRIPT.indexOf('THE PLAYERS IMAGE LAYER');
  assert.ok(SCRIPT.indexOf('gh release upload') < at, 'after the upload');
  assert.ok(SCRIPT.indexOf('COMPLETENESS GATE') < at, 'after the completeness gate');
  assert.ok(SCRIPT.indexOf('manifest and payload agree') < at, 'after the payload manifest check');
});

test('FINALIZE_SKIP_IMAGE=1 skips it, and so does missing docker/buildx or registry login', () => {
  assert.match(image, /if \[ "\$\{FINALIZE_SKIP_IMAGE:-\}" = "1" \]; then\s+image_skip/);
  assert.match(image, /! command -v docker >\/dev\/null 2>&1 \|\| ! docker buildx version >\/dev\/null 2>&1/);
  assert.match(image, /elif ! registry_logged_in; then\s+image_skip/);
  // The skip branches come BEFORE the branch that builds.
  const build = image.indexOf('docker buildx build');
  for (const guard of ['FINALIZE_SKIP_IMAGE', 'command -v docker', 'registry_logged_in; then']) {
    assert.ok(image.indexOf(guard) > -1 && image.indexOf(guard) < build, `${guard} guards the build`);
  }
});

test('the login check never prints the docker config', () => {
  const fn = image.slice(image.indexOf('registry_logged_in() {'), image.indexOf('\n}\n', image.indexOf('registry_logged_in() {')));
  assert.doesNotMatch(fn, /print\(/, 'it only exits 0/1');
  assert.doesNotMatch(image, /cat [^\n]*config\.json/);
});

test('it pushes the tags and platforms release.yml pushes', () => {
  assert.match(RELEASE, /platforms: linux\/amd64,linux\/arm64/);
  assert.match(image, /IMAGE_PLATFORMS="linux\/amd64,linux\/arm64"/);
  assert.match(RELEASE, /TAGS="ghcr\.io\/screentinker\/screentinker:\$VERSION"/);
  assert.match(image, /IMAGE="\$\{FINALIZE_IMAGE_REPO:-ghcr\.io\/screentinker\/screentinker\}"/);
  assert.match(image, /IMAGE_TAGS="\$IMAGE:\$VERSION"/);
  // :latest only for a final release, exactly as release.yml (#80).
  assert.match(image, /case "\$VERSION" in \*-\*\) ;; \*\) IMAGE_TAGS="\$IMAGE_TAGS \$IMAGE:latest" ;; esac/);
  assert.match(image, /docker buildx build --builder "\$BUILDER" --platform "\$IMAGE_PLATFORMS"/);
  assert.match(image, /-f docker\/Dockerfile\.players "\$\{TAG_ARGS\[@\]\}" --push "\$STAGE"/);
});

test('it stages every file the server serves and builds on the CI image by digest', () => {
  for (const f of ['ScreenTinker.apk', 'ScreenTinker.apk.version', 'ScreenTinker.wgt', 'ScreenTinker.ipk', 'com.lg.app.signage.ipk']) {
    assert.ok(image.includes(f), `${f} is staged`);
  }
  assert.match(image, /\[ -s "\$STAGE\/\$f" \] \|\| \{ echo "ERROR/, 'an empty or missing file refuses the build');
  assert.match(image, /io\.screentinker\.players\.base/, 'a re-run rebuilds on the recorded CI image');
  assert.match(image, /case "\$BASE_REF" in "\$IMAGE"@sha256:\*\)/, 'the base is a digest, never a moving tag');
});

test('it verifies the pushed manifest and the files in the pushed image', () => {
  assert.match(image, /docker buildx imagetools inspect "\$t" --format '\{\{json \.Manifest\}\}'/);
  assert.match(image, /"linux\/amd64 linux\/arm64"/);
  assert.match(image, /docker run --rm --pull always --platform "\$plat" --entrypoint sh "\$IMAGE:\$VERSION"/);
  assert.match(image, /\$GOT_SIZES" != "\$EXPECT_SIZES"/);
});

test('Dockerfile.players adds the files and nothing else', () => {
  assert.match(LAYER, /^ARG BASE_IMAGE\nFROM \$\{BASE_IMAGE\}$/m);
  assert.match(LAYER, /^COPY --chown=0:0 \. \/app\/player-dist\/$/m);
  assert.doesNotMatch(LAYER, /^\s*(RUN|CMD|ENTRYPOINT|USER|ENV|WORKDIR|VOLUME|EXPOSE)\b/m, 'no RUN (no emulation needed), no runtime change');
  // /app/player-dist is where config.playerDistDir lands when the server runs from /app/server.
  assert.match(read('Dockerfile'), /^WORKDIR \/app\/server$/m);
});
